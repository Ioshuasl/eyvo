import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { request } from "node:http";
import { createServer } from "node:net";
import os from "node:os";
import { performance } from "node:perf_hooks";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { RedisContainer } from "@testcontainers/redis";
import { Redis } from "ioredis";
import pg from "pg";
import { ephemeralKeys } from "../fixtures/ephemeral_keys.mjs";

/**
 * Local experimental measure of the event streams against the compiled API:
 * node tests/load/streams.mjs (after pnpm build). Takes about one minute.
 */
const STEPS = [10, 50, 100];
const BURST = 50;
const HOLD_MS = 6000;
const PER_SESSION = 2;

const print = (label, value) =>
  process.stdout.write(`${label} ${JSON.stringify(value)}\n`);
const summary = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q) =>
    Math.round(
      sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] ?? 0,
    );
  return { n: sorted.length, p50: at(0.5), p95: at(0.95), max: at(1) };
};

const [postgres, redis] = await Promise.all([
  new PostgreSqlContainer("postgres:17-alpine").start(),
  new RedisContainer("redis:7-alpine").start(),
]);
const db = new pg.Client({ connectionString: postgres.getConnectionUri() });
const admin = new Redis(redis.getConnectionUrl());
let api;

try {
  const DATABASE_URL = postgres.getConnectionUri();
  execFileSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    { env: { ...process.env, DATABASE_URL }, stdio: "ignore" },
  );
  await db.connect();
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  probe.close();
  // The child reports its own memory and CPU, which no endpoint exposes.
  const meter = `
    setInterval(() => process.send({
      rss: process.memoryUsage().rss,
      heap: process.memoryUsage().heapUsed,
      cpu: process.cpuUsage(),
    }), 250).unref();
  `;
  api = spawn(
    process.execPath,
    [
      "--import",
      `data:text/javascript,${encodeURIComponent(meter)}`,
      "dist/src/server.js",
    ],
    {
      env: {
        ...process.env,
        ...ephemeralKeys().env,
        NODE_ENV: "test",
        PORT: String(port),
        DATABASE_URL,
        REDIS_URL: redis.getConnectionUrl(),
        // Ten times the default pace, to measure the cost of authorizing.
        EYVO_STREAM_HEARTBEAT_MS: "2000",
        EYVO_AUTH_REGISTER_IP_LIMIT: "1000",
        EYVO_AUTH_LOGIN_IP_LIMIT: "1000",
      },
      stdio: ["ignore", "pipe", "inherit", "ipc"],
    },
  );
  let output = "";
  api.stdout.on("data", (chunk) => (output += chunk));
  let usage = { rss: 0, heap: 0, cpu: { user: 0, system: 0 } };
  api.on("message", (message) => (usage = message));
  const megabytes = (bytes) => Math.round(bytes / 1024 / 1024);
  const endpoint = `http://127.0.0.1:${port}/api/v1`;
  const call = (path, init) => globalThis.fetch(endpoint + path, init);
  while (!(await call("/health/ready").catch(() => null))?.ok) await delay(100);

  print("environment", {
    node: process.version,
    platform: `${os.platform()} ${os.release()}`,
    cpus: os.cpus().length,
    totalMemoryMB: megabytes(os.totalmem()),
    freeMemoryMB: megabytes(os.freemem()),
  });

  const people = [];
  for (let index = 0; index < Math.max(...STEPS) / PER_SESSION; index++) {
    const init = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: `${randomUUID()}@example.invalid`,
        password: "senha sintética longa",
      }),
    };
    await call("/auth/register", init);
    const { data } = await (await call("/auth/login", init)).json();
    const authorization = `Bearer ${data.accessToken}`;
    const reading = await call("/glucose/readings", {
      method: "POST",
      headers: {
        ...init.headers,
        Authorization: authorization,
        "Idempotency-Key": randomUUID(),
      },
      body: JSON.stringify({
        externalId: randomUUID(),
        measuredAt: new Date().toISOString(),
        value: "100",
        unit: "mg/dL",
      }),
    });
    if (reading.status !== 201) throw new Error(`HTTP ${reading.status}`);
    people.push({ authorization });
  }
  const streams = (
    await db.query("SELECT id FROM glucose_streams ORDER BY id")
  ).rows.map(({ id }) => id);

  function open({ authorization }) {
    return new Promise((resolve, reject) => {
      const startedAt = performance.now();
      const client = { seen: 0n, heartbeats: 0, ended: false, arrivals: [] };
      const req = request(
        `${endpoint}/glucose/stream`,
        { headers: { Authorization: authorization }, agent: false },
        (res) => {
          client.status = res.statusCode;
          let rest = "";
          res.setEncoding("utf8");
          res.on("data", (chunk) => {
            const frames = (rest + chunk).split("\n\n");
            rest = frames.pop();
            for (const frame of frames) {
              if (frame.startsWith("event: ready")) {
                client.readyMs = performance.now() - startedAt;
                resolve(client);
              } else if (frame.startsWith(":")) client.heartbeats++;
              const id = /\nid: (\d+)/.exec(frame)?.[1];
              if (id) {
                if (BigInt(id) <= client.seen) client.regressed = true;
                client.seen = BigInt(id);
                client.arrivals.push(performance.now());
              }
            }
          });
          res.on("error", () => undefined);
          res.on("close", () => (client.ended = true));
          if (res.statusCode !== 200) resolve(client);
        },
      );
      req.on("error", reject);
      req.end();
      client.close = () => req.destroy();
    });
  }

  let revision = 1n;
  const announce = async () => {
    revision++;
    const pipeline = admin.pipeline();
    for (const streamId of streams) {
      pipeline.publish(
        "eyvo:glucose.changed",
        JSON.stringify({
          version: 1,
          eventId: randomUUID(),
          streamId,
          revision: String(revision),
          occurredAt: new Date().toISOString(),
        }),
      );
    }
    await pipeline.exec();
  };
  const settle = async (clients) => {
    const end = performance.now() + 15_000;
    while (clients.some((client) => !client.ended && client.seen < revision)) {
      if (performance.now() > end) return false;
      await delay(5);
    }
    return true;
  };

  print("idle", { rssMB: megabytes(usage.rss), heapMB: megabytes(usage.heap) });
  for (const size of [...STEPS, STEPS.at(-1)]) {
    const clients = await Promise.all(
      Array.from({ length: size }, (_, index) =>
        open(people[Math.floor(index / PER_SESSION)]),
      ),
    );
    const cpu = usage.cpu;
    const holdStart = performance.now();
    // REST latency while the streams keep authorizing on the same pool.
    const rest = [];
    while (performance.now() - holdStart < HOLD_MS) {
      const at = performance.now();
      const response = await call("/glucose/readings", {
        headers: { Authorization: people[0].authorization },
      });
      await response.arrayBuffer();
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      rest.push(performance.now() - at);
      await delay(50);
    }
    const seconds = (performance.now() - holdStart) / 1000;
    const spent =
      (usage.cpu.user - cpu.user + usage.cpu.system - cpu.system) / 1e6;
    const heartbeats = clients.reduce((sum, c) => sum + c.heartbeats, 0);
    const sentAt = performance.now();
    await announce();
    const delivered = await settle(clients);
    const fanout = clients.flatMap(({ arrivals }) =>
      arrivals.slice(-1).map((at) => at - sentAt),
    );
    const burstAt = performance.now();
    const before = clients.reduce((sum, c) => sum + c.arrivals.length, 0);
    for (let index = 0; index < BURST; index++) await announce();
    const converged = await settle(clients);
    print(`streams ${size}`, {
      opened: clients.filter(({ status }) => status === 200).length,
      endedEarly: clients.filter(({ ended }) => ended).length,
      readyMs: summary(clients.map(({ readyMs }) => readyMs)),
      heartbeatsPerSecond: Math.round(heartbeats / seconds),
      cpuPercentOfOneCore: Math.round((spent / seconds) * 100),
      restMs: summary(rest),
      delivered,
      fanoutMs: summary(fanout),
      burst: {
        converged,
        ms: Math.round(performance.now() - burstAt),
        published: BURST * size,
        framesReceived:
          clients.reduce((sum, c) => sum + c.arrivals.length, 0) - before,
      },
      regressed: clients.some(({ regressed }) => regressed),
      rssMB: megabytes(usage.rss),
      heapMB: megabytes(usage.heap),
    });
    // The last round stays open for the shutdown below.
    if (size === STEPS.at(-1) && api.lastRound) {
      const stoppedAt = performance.now();
      const exited = once(api, "exit");
      api.kill("SIGTERM");
      await exited;
      while (clients.some(({ ended }) => !ended)) await delay(5);
      print("shutdown", {
        ms: Math.round(performance.now() - stoppedAt),
        graceful: process.platform !== "win32",
      });
    } else {
      for (const client of clients) client.close();
      const closedAt = performance.now();
      while ((await admin.keys("eyvo:stream:*")).length > 0) await delay(10);
      print("cleanup", { leasesMs: Math.round(performance.now() - closedAt) });
      api.lastRound = size === STEPS.at(-1);
    }
  }
  const errors = output.split("\n").filter((line) => /"level":50/.test(line));
  print("api errors", errors.length);
} finally {
  api?.kill();
  admin.disconnect();
  await db.end().catch(() => undefined);
  await Promise.all([postgres.stop(), redis.stop()]);
}
