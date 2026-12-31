import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { request } from "node:http";
import { createServer } from "node:net";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { RedisContainer } from "@testcontainers/redis";
import { Redis } from "ioredis";
import pg from "pg";
import { ephemeralKeys } from "./fixtures/ephemeral_keys.mjs";

/** Runs the compiled API and worker as separate processes on real services. */
const [postgres, redis] = await Promise.all([
  new PostgreSqlContainer("postgres:17-alpine").start(),
  new RedisContainer("redis:7-alpine").start(),
]);
const children = [];
let redisStopped = false;
let subscriber;

async function freePort() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  server.close();
  return port;
}

function run(script, env) {
  const child = spawn(process.execPath, [script], {
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.output = "";
  child.stdout.on("data", (data) => (child.output += data));
  child.stderr.on("data", (data) => (child.output += data));
  children.push(child);
  return child;
}

async function until(check, label) {
  const end = Date.now() + 30_000;
  for (;;) {
    if (await check().catch(() => false)) return;
    assert(Date.now() < end, `Timed out: ${label}`);
    await delay(100);
  }
}

try {
  const DATABASE_URL = postgres.getConnectionUri();
  execFileSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    { env: { ...process.env, DATABASE_URL } },
  );
  const port = await freePort();
  const env = {
    ...ephemeralKeys().env,
    NODE_ENV: "test",
    PORT: String(port),
    DATABASE_URL,
    REDIS_URL: redis.getConnectionUrl(),
    EYVO_OUTBOX_POLL_MS: "100",
    EYVO_STREAM_LEASE_MS: "5000",
  };
  const announced = [];
  subscriber = new Redis(redis.getConnectionUrl());
  subscriber.on("message", (_channel, message) => announced.push(message));
  await subscriber.subscribe("eyvo:glucose.changed");

  const api = run("dist/src/server.js", env);
  const worker = run("dist/src/worker.js", env);
  const endpoint = `http://127.0.0.1:${port}/api/v1`;
  const call = (path, options) => globalThis.fetch(endpoint + path, options);
  await until(async () => (await call("/health/ready")).ok, "api ready");

  const profile = await call("/users/me");
  assert.equal(profile.status, 401);
  assert.equal(profile.headers.get("www-authenticate"), "Bearer");
  assert.equal((await profile.json()).code, "UNAUTHENTICATED");

  const json = { "Content-Type": "application/json" };
  const account = JSON.stringify({
    email: "smoke@example.invalid",
    password: "senha sintética longa",
  });
  const post = { method: "POST", headers: json, body: account };
  assert.equal((await call("/auth/register", post)).status, 200);
  const login = await (await call("/auth/login", post)).json();
  const authorization = `Bearer ${login.data.accessToken}`;
  const source = await call("/glucose/sources", {
    method: "POST",
    headers: { Authorization: authorization },
  });
  assert.equal(source.status, 201);
  const { secret } = (await source.json()).data;

  /** Opens an event stream and keeps what it receives. */
  const listen = (path = endpoint) =>
    new Promise((resolve, reject) => {
      const headers = { Authorization: authorization };
      const options = { headers, agent: false };
      const req = request(`${path}/glucose/stream`, options, (res) => {
        const stream = { status: res.statusCode, text: "", clean: false };
        res.on("data", (chunk) => (stream.text += chunk));
        res.on("end", () => (stream.clean = true));
        res.on("error", () => undefined);
        stream.closed = new Promise((done) => res.on("close", done));
        resolve(stream);
      });
      req.on("error", reject);
      req.end();
    });
  let events;
  await until(async () => {
    events = await listen();
    return events.status === 200;
  }, "event stream");

  const upload = async () => {
    const response = await call("/glucose/xdrip/v1/entries", {
      method: "POST",
      headers: {
        ...json,
        "api-secret": createHash("sha1").update(secret).digest("hex"),
      },
      body: JSON.stringify([
        { type: "sgv", date: Date.now(), sgv: 123, direction: "Flat" },
      ]),
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).data.stored, 1);
  };
  const terminate = async (child) => {
    const exited = once(child, "exit");
    child.kill("SIGTERM");
    const [code] = await exited;
    // Windows cannot deliver SIGTERM to a child; it terminates the process.
    if (process.platform !== "win32") assert.equal(code, 0);
  };
  await upload();
  await until(async () => announced.length === 1, "worker announcement");
  assert.equal(JSON.parse(announced[0]).revision, "1");
  await until(
    async () => events.text.includes("id: 1\n"),
    "change announced by the compiled API",
  );
  assert.match(events.text, /^event: ready\n/);
  const sync = async (cursor) => {
    const query = cursor ? "?cursor=" + encodeURIComponent(cursor) : "";
    const response = await call("/glucose/sync" + query, {
      headers: { Authorization: authorization },
    });
    assert.equal(response.status, 200);
    return response.json();
  };
  const initial = await sync();
  assert.equal(initial.meta.revision, "1");
  assert.equal(initial.data.length, 1);
  assert(initial.meta.checkpoint);
  await terminate(worker);

  // Its delivery proves that this worker was connected before Redis goes away.
  const orphan = run("dist/src/worker.js", env);
  await upload();
  await until(async () => announced.length === 2, "second announcement");
  assert.equal(JSON.parse(announced[1]).revision, "2");

  const incremental = await sync(initial.meta.checkpoint);
  assert.equal(incremental.data.length, 1);
  assert.equal(incremental.data[0].revision, JSON.parse(announced[1]).revision);
  assert.equal(incremental.meta.revision, "2");

  // F6: a resend after the first answer does not count the dose twice.
  const insulinNote = "SYNTHETIC_INSULIN_NOTE";
  const administration = {
    method: "POST",
    headers: {
      ...json,
      Authorization: authorization,
      "Idempotency-Key": "smoke-insulin-0001",
    },
    body: JSON.stringify({
      externalId: "00000000-0000-4000-8000-000000000001",
      administeredAt: "2026-01-01T12:00:00.000Z",
      insulinType: "rapid_acting",
      dose: "1.25",
      unit: "U",
      method: "pen",
      notes: insulinNote,
    }),
  };
  const recorded = await call("/insulin/administrations", administration);
  assert.equal(recorded.status, 201);
  const original = (await recorded.json()).data;
  const retried = await call("/insulin/administrations", administration);
  assert.equal(retried.status, 201);
  assert.deepEqual((await retried.json()).data, original);
  const doses = await call("/insulin/administrations", {
    headers: { Authorization: authorization },
  });
  assert.equal(doses.status, 200);
  assert.deepEqual((await doses.json()).data, [original]);

  // F7: the compiled API reads a synthetic catalog, only for a signed-in user.
  assert.equal((await call("/nutrition/foods")).status, 401);
  const read = async (path) => {
    const response = await call("/nutrition/foods" + path, {
      headers: { Authorization: authorization },
    });
    assert.equal(response.status, 200);
    return (await response.json()).data;
  };
  assert.deepEqual(await read(""), []);
  const foodId = "00000000-0000-4000-8000-000000000007";
  const catalog = new pg.Client({ connectionString: DATABASE_URL });
  await catalog.connect();
  try {
    await catalog.query(`
      WITH source AS (
        INSERT INTO nutrition_sources (name, version, reference)
        VALUES ('Synthetic source', '1', 'Synthetic reference') RETURNING id
      ), food AS (
        INSERT INTO nutrition_foods
          (id, source_id, external_code, name, search_name, status, published_at)
        SELECT '${foodId}', id, 'SMOKE', 'Synthetic food', 'synthetic food',
               'published', now() FROM source RETURNING id
      ), nutrient AS (
        INSERT INTO nutrition_nutrients (code, name, unit)
        VALUES ('smoke_test', 'Synthetic nutrient', 'g') RETURNING id
      )
      INSERT INTO nutrition_food_nutrients (food_id, nutrient_id, amount_per_100g)
      SELECT food.id, nutrient.id, 12.3456 FROM food, nutrient`);
  } finally {
    await catalog.end();
  }
  assert.deepEqual(
    (await read("?q=synthetic")).map(({ id }) => id),
    [foodId],
  );
  const portion = await read(`/${foodId}?weightGrams=33.333`);
  assert.equal(portion.proportional.nutrients[0].amount, "4.1152");

  // F4-T40: SIGTERM ends the open streams and then the process.
  const streams = [events, await listen(), await listen()];
  assert.equal(streams[2].status, 200);
  assert.equal((await listen()).status, 429);
  const stoppedAt = Date.now();
  await terminate(api);
  assert(Date.now() - stoppedAt < 5000, "API took too long to stop");
  await Promise.all(streams.map(({ closed }) => closed));
  if (process.platform !== "win32") {
    assert(streams.every(({ clean }) => clean));
    assert(api.output.includes("streams stopped"));
  }

  // F4-T45: the places of a process killed abruptly come back with its leases.
  const killed = run("dist/src/server.js", env);
  await until(async () => (await call("/health/ready")).ok, "second api");
  let held = 0;
  await until(async () => {
    if ((await listen()).status === 200) held++;
    return held === 3;
  }, "three streams");
  const died = once(killed, "exit");
  killed.kill("SIGKILL");
  await died;
  const heir = run("dist/src/server.js", env);
  await until(async () => (await call("/health/ready")).ok, "third api");
  let refusals = 0;
  await until(async () => {
    const { status } = await listen();
    if (status === 429) refusals++;
    return status === 200;
  }, "places of the killed process");
  assert(refusals > 0, "the killed process should still hold its places");
  await terminate(heir);
  for (const child of children) {
    assert(!child.output.includes(secret));
    assert(!child.output.includes(insulinNote));
  }

  // F3.1-T43: the compiled worker still stops when Redis goes away, whether it
  // lost the connection while running or never had one.
  // This script's own client is not what is under test.
  subscriber.disconnect();
  await redis.stop();
  redisStopped = true;
  const unconnected = run("dist/src/worker.js", env);
  await until(
    async () => unconnected.output.includes("worker started"),
    "worker without Redis",
  );
  await delay(3000);
  const stopping = [orphan, unconnected].map(async (child) => {
    const exited = once(child, "exit");
    child.kill("SIGTERM");
    const stopped = await Promise.race([
      exited,
      delay(20_000, null, { ref: false }),
    ]);
    assert(stopped, "worker did not stop with Redis unavailable");
    if (process.platform !== "win32") {
      assert.equal(stopped[0], 0);
      assert(child.output.includes("worker stopped"));
    }
  });
  await Promise.all(stopping);
} catch (error) {
  for (const child of children) process.stderr.write(child.output);
  throw error;
} finally {
  subscriber?.disconnect();
  for (const child of children) child.kill();
  await Promise.all([postgres.stop(), redisStopped || redis.stop()]);
}
