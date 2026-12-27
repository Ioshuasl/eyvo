import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { RedisContainer } from "@testcontainers/redis";
import pg from "pg";
import { ephemeralKeys } from "../fixtures/ephemeral_keys.mjs";

/** Local experimental baseline: node tests/load/run.mjs (after pnpm build). */
const [postgres, redis] = await Promise.all([
  new PostgreSqlContainer("postgres:17-alpine").start(),
  new RedisContainer("redis:7-alpine").start(),
]);
const children = [];
const statuses = {};
const print = (label, value) =>
  process.stdout.write(`${label} ${JSON.stringify(value)}\n`);
const db = new pg.Client({ connectionString: postgres.getConnectionUri() });

function run(script, env) {
  const child = spawn(process.execPath, [script], {
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "ignore"],
  });
  // Count HTTP statuses from the sanitized request log.
  child.stdout.on("data", (data) => {
    for (const [, status] of String(data).matchAll(/"status":(\d{3})/g)) {
      statuses[status] = (statuses[status] ?? 0) + 1;
    }
  });
  children.push(child);
  return child;
}

const outbox = async () =>
  (
    await db.query(
      "SELECT count(*)::int total, count(*) FILTER (WHERE status = 'processed')::int processed, count(*) FILTER (WHERE status = 'failed')::int failed FROM glucose_outbox_deliveries",
    )
  ).rows[0];

async function drain() {
  const startedAt = Date.now();
  const before = await outbox();
  for (;;) {
    const now = await outbox();
    if (now.processed + now.failed === now.total) {
      const seconds = (Date.now() - startedAt) / 1000;
      return {
        backlog: before.total - before.processed,
        seconds,
        perSecond: Math.round((now.processed - before.processed) / seconds),
        failed: now.failed,
      };
    }
    await delay(500);
  }
}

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
  const env = {
    ...ephemeralKeys().env,
    NODE_ENV: "test",
    PORT: String(port),
    DATABASE_URL,
    REDIS_URL: redis.getConnectionUrl(),
    EYVO_AUTH_REGISTER_IP_LIMIT: "1000",
    EYVO_AUTH_LOGIN_IP_LIMIT: "1000",
    EYVO_XDRIP_REQUEST_LIMIT: "10000",
  };
  run("dist/src/server.js", env);
  const api = `http://127.0.0.1:${port}/api/v1`;
  for (let attempt = 0; ; attempt++) {
    const ready = await globalThis
      .fetch(`${api}/health/ready`)
      .catch(() => null);
    if (ready?.ok) break;
    if (attempt > 100) throw new Error("API not ready");
    await delay(100);
  }
  const devices = [];
  for (let index = 0; index < 20; index++) {
    const body = JSON.stringify({
      email: `load${index}@example.invalid`,
      password: "senha sintética longa",
    });
    const post = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    };
    await globalThis.fetch(`${api}/auth/register`, post);
    const login = await (
      await globalThis.fetch(`${api}/auth/login`, post)
    ).json();
    const source = await (
      await globalThis.fetch(`${api}/glucose/sources`, {
        method: "POST",
        headers: { Authorization: `Bearer ${login.data.accessToken}` },
      })
    ).json();
    devices.push(createHash("sha1").update(source.data.secret).digest("hex"));
  }
  // The worker stays off while k6 runs, so that a backlog accumulates.
  const k6 = spawn(
    "docker",
    [
      "run",
      "--rm",
      "-i",
      "--add-host=host.docker.internal:host-gateway",
      "-e",
      `API=http://host.docker.internal:${port}`,
      "-e",
      `DEVICES=${JSON.stringify(devices)}`,
      "grafana/k6:1.3.0",
      "run",
      "--quiet",
      "-",
    ],
    { stdio: ["pipe", "inherit", "inherit"] },
  );
  const { createReadStream } = await import("node:fs");
  createReadStream("tests/load/ingest.k6.js").pipe(k6.stdin);
  const [code] = await once(k6, "exit");
  if (code !== 0) throw new Error(`k6 exited with ${code}`);

  const counts = (
    await db.query(
      "SELECT (SELECT count(*) FROM glucose_readings)::int readings, (SELECT count(*) FROM (SELECT DISTINCT source_id, external_id FROM glucose_readings) d)::int distinct_readings, (SELECT count(*) FROM glucose_outbox_events)::int events",
    )
  ).rows[0];
  print("statuses", statuses);
  print("stored", counts);
  // Two dispatchers and two consumers drain the backlog concurrently.
  run("dist/src/worker.js", env);
  run("dist/src/worker.js", env);
  print("backlog recovery", await drain());
} finally {
  for (const child of children) child.kill();
  await db.end().catch(() => undefined);
  await Promise.all([postgres.stop(), redis.stop()]);
}
