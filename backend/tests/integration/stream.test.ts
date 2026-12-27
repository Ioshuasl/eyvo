import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import {
  RedisContainer,
  type StartedRedisContainer,
} from "@testcontainers/redis";
import { Redis } from "ioredis";
import { pino } from "pino";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import { createApp } from "../../src/app.js";
import { composeApi } from "../../src/bootstrap/api.js";
import { createEventStream } from "../../src/bootstrap/event_stream.js";
import { apiDocument } from "../../src/bootstrap/openapi.js";
import { startWorker } from "../../src/bootstrap/worker.js";
import { createRedisLeases } from "../../src/infra/cache/redis_leases.js";
import { createDatabase } from "../../src/infra/database/database.js";
import { createGlucoseSnapshotPorts } from "../../src/packages/glucose/glucose_module.js";
import { start } from "../../src/server.js";
import { ephemeralKeys } from "../fixtures/ephemeral_keys.mjs";
import { connectEvents, type EventClient } from "../fixtures/event_client.js";
import { AccessDenied, GlucoseMirror } from "../fixtures/glucose_mirror.js";
import { prismaMigration } from "../fixtures/migrate.js";
import { tcpSwitch } from "../fixtures/tcp_switch.js";
import { until } from "../fixtures/until.js";
import { sgvEntry } from "../fixtures/xdrip_entries.js";

const password = "senha sintética longa";
const keys = ephemeralKeys().env;
type Relay = Awaited<ReturnType<typeof tcpSwitch>>;
type Person = Awaited<ReturnType<typeof account>>;
type Api = Awaited<ReturnType<typeof startApi>>;

let postgres: StartedPostgreSqlContainer | undefined;
let redis: StartedRedisContainer | undefined;
let db: ReturnType<typeof createDatabase>;
let admin: Redis;
let redisRelay: Relay;
let databaseRelay: Relay;
let databaseUrl: string;
let relayedDatabaseUrl: string;
let prefix: string;
let logs: string[];
/** Added to the real time, so that timers and the clock agree. */
let offset: number;
const cleanups: (() => unknown)[] = [];

const clock = () => new Date(Date.now() + offset);
const logger = () =>
  pino({ base: null }, { write: (line: string) => void logs.push(line) });

beforeAll(async () => {
  [postgres, redis] = await Promise.all([
    new PostgreSqlContainer("postgres:17-alpine").start(),
    new RedisContainer("redis:7-alpine").start(),
  ]);
  databaseUrl = postgres.getConnectionUri();
  prismaMigration(databaseUrl, "migrate", "deploy");
  db = createDatabase(databaseUrl);
  admin = new Redis(redis.getConnectionUrl());
  redisRelay = await tcpSwitch(redis.getHost(), redis.getPort());
  databaseRelay = await tcpSwitch(postgres.getHost(), postgres.getPort());
  const relayed = new URL(databaseUrl);
  relayed.hostname = "127.0.0.1";
  relayed.port = String(databaseRelay.port);
  relayedDatabaseUrl = relayed.href;
});

afterAll(async () => {
  admin?.disconnect();
  await redisRelay?.close();
  await databaseRelay?.close();
  await db?.close();
  await Promise.all([postgres?.stop(), redis?.stop()]);
});

beforeEach(async () => {
  prefix = `t-${randomUUID().slice(0, 8)}`;
  logs = [];
  offset = 0;
  redisRelay.set(true);
  databaseRelay.set(true);
  // Workers of one test must not announce the events of another.
  await db.client.glucoseOutboxEvent.deleteMany();
});

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const configuration = (changes: Record<string, string> = {}) => ({
  ...keys,
  NODE_ENV: "test",
  PORT: "0",
  DATABASE_URL: relayedDatabaseUrl,
  REDIS_URL: `redis://127.0.0.1:${redisRelay.port}`,
  EYVO_QUEUE_PREFIX: prefix,
  EYVO_OUTBOX_POLL_MS: "50",
  EYVO_AUTH_LOGIN_IP_LIMIT: "1000",
  EYVO_AUTH_LOGIN_ACCOUNT_LIMIT: "1000",
  EYVO_AUTH_REGISTER_IP_LIMIT: "1000",
  ...changes,
});

/** One replica of the API on a real port, with its own pool and Redis. */
async function startApi(changes?: Record<string, string>, host = "127.0.0.1") {
  const env = configuration(changes);
  const database = createDatabase(env.DATABASE_URL);
  const events = createEventStream(env, logger(), clock);
  const { stats, listening } = events;
  if (!stats || !listening) throw new Error("Streams are disabled");
  const mount = await composeApi(database, env, clock, undefined, events);
  const server = createApp(database.probe, logger(), true, {
    mount,
    document: apiDocument,
  }).listen(0, host);
  await once(server, "listening");
  let closing: Promise<void> | undefined;
  const close = () =>
    (closing ??= (async () => {
      await events.close();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await database.close();
    })());
  cleanups.push(close);
  await until(() => listening(), "subscriber");
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/api/v1`,
    port,
    stats,
    listening,
    close,
  };
}

async function worker() {
  const running = await startWorker(
    configuration({ DATABASE_URL: databaseUrl }),
    logger(),
    clock,
  );
  cleanups.push(() => running.shutdown());
  return running;
}

const call = (
  api: Api,
  path: string,
  init: {
    method?: string;
    token?: string;
    body?: unknown;
    headers?: object;
  } = {},
) =>
  fetch(api.url + path, {
    method: init.method ?? "GET",
    headers: {
      ...(init.token && { Authorization: `Bearer ${init.token}` }),
      ...(init.body !== undefined && { "Content-Type": "application/json" }),
      ...init.headers,
    },
    ...(init.body !== undefined && { body: JSON.stringify(init.body) }),
  });

async function data(response: Response) {
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return ((await response.json()) as { data: Record<string, string> }).data;
}

async function login(api: Api, email: string) {
  const tokens = await data(
    await call(api, "/auth/login", {
      method: "POST",
      body: { email, password },
    }),
  );
  return {
    token: String(tokens.accessToken),
    refresh: String(tokens.refreshToken),
  };
}

async function account(api: Api) {
  const email = `${randomUUID()}@example.invalid`;
  await call(api, "/auth/register", {
    method: "POST",
    body: { email, password },
  });
  const session = await login(api, email);
  const { id } = await data(
    await call(api, "/users/me", { token: session.token }),
  );
  return { email, id: String(id), ...session };
}

async function stream(
  api: Api,
  token?: string,
  headers: Record<string, string> = {},
  query = "",
): Promise<EventClient> {
  const client = await connectEvents(`${api.url}/glucose/stream${query}`, {
    Accept: "text/event-stream",
    ...(token && { Authorization: `Bearer ${token}` }),
    ...headers,
  });
  cleanups.push(client.close);
  return client;
}

async function opened(api: Api, person: { token: string }) {
  const client = await stream(api, person.token);
  expect(client.status).toBe(200);
  await client.ready();
  return client;
}

async function record(api: Api, person: Person, key = randomUUID(), body = {}) {
  const response = await call(api, "/glucose/readings", {
    method: "POST",
    token: person.token,
    headers: { "Idempotency-Key": key },
    body: {
      externalId: randomUUID(),
      measuredAt: new Date(Date.now() - 1000).toISOString(),
      value: "123.4567",
      unit: "mg/dL",
      ...body,
    },
  });
  expect(response.status).toBe(201);
}

async function readings(api: Api, person: { token: string }, query = "") {
  const response = await call(api, `/glucose/readings${query}`, {
    token: person.token,
  });
  if (response.status === 401) throw new AccessDenied();
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return (await response.json()) as {
    data: { value: string }[];
    meta: {
      requestId: string;
      revision: string;
      pagination: { nextCursor: string | null };
    };
  };
}

const streamId = async (person: Person) =>
  (
    await db.client.glucoseStream.findUniqueOrThrow({
      where: { ownerId: person.id },
    })
  ).id;

/** What the worker publishes, under the control of the test. */
async function announce(id: string, revision: string, changes: object = {}) {
  await admin.publish(
    `${prefix}:glucose.changed`,
    JSON.stringify({
      version: 1,
      eventId: randomUUID(),
      streamId: id,
      revision,
      occurredAt: "2026-12-27T12:00:00.000Z",
      ...changes,
    }),
  );
}

const revoke = (person: Person) =>
  db.client.session.updateMany({
    where: { userId: person.id },
    data: { revokedAt: clock() },
  });

test("T01/T10/T11/T12 a stream opens before any reading and announces the first one", async () => {
  const api = await startApi();
  await worker();
  const person = await account(api);
  const client = await opened(api, person);
  expect(client.headers).toMatchObject({
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-store, no-transform",
    "x-accel-buffering": "no",
  });
  expect(client.headers["content-encoding"]).toBeUndefined();
  expect(client.frames()[0]).toMatch(
    /^event: ready\ndata: {"version":1,"timestamp":"\d{4}-[^"]+Z","payload":{}}$/,
  );
  // Reading creates nothing.
  expect(await readings(api, person)).toMatchObject({
    data: [],
    meta: { revision: "0", pagination: { nextCursor: null } },
  });
  expect(
    await db.client.glucoseStream.count({ where: { ownerId: person.id } }),
  ).toBe(0);
  await record(api, person);
  await client.sees("1");
  const event = await db.client.glucoseOutboxEvent.findFirstOrThrow();
  expect(client.frames()[1]).toBe(
    `event: glucose.changed\nid: 1\ndata: {"version":1,"timestamp":"${event.occurredAt.toISOString()}","payload":{"revision":"1"}}`,
  );
  expect((await readings(api, person)).meta.revision).toBe("1");
});

test("T02-T09 nothing but a valid access token of the owner opens a stream", async () => {
  const api = await startApi();
  const person = await account(api);
  const other = await account(api);
  const source = await data(
    await call(api, "/glucose/sources", {
      method: "POST",
      token: person.token,
    }),
  );
  const secret = String(source.secret);
  const refused = async (
    status: number,
    token?: string,
    headers?: Record<string, string>,
    query?: string,
  ) => {
    const client = await stream(api, token, headers, query);
    await client.end();
    expect(client.status).toBe(status);
    expect(client.headers["content-type"]).toMatch(/problem\+json/);
    expect(client.text()).not.toContain("event:");
  };
  await refused(401);
  await refused(401, "invalid");
  await refused(401, person.token.slice(0, -4) + "AAAA");
  await refused(401, person.refresh);
  await refused(401, undefined, {}, `?access_token=${person.token}`);
  await refused(401, secret);
  await refused(401, undefined, {
    "api-secret": createHash("sha1").update(secret).digest("hex"),
  });
  for (const query of [
    `?access_token=${person.token}`,
    `?userId=${other.id}`,
    `?ownerId=${other.id}`,
    "?streamId=x",
    "?channel=x",
  ])
    await refused(422, person.token, {}, query);
  await refused(422, person.token, { "Content-Length": "2" });
  await refused(406, person.token, { Accept: "application/json" });
  expect(
    (await call(api, `/glucose/stream/${other.id}`, { token: person.token }))
      .status,
  ).toBe(404);
  const head = await call(api, "/glucose/stream", {
    method: "HEAD",
    token: person.token,
  });
  expect(head.status).toBe(405);
  offset = 601_000;
  await refused(401, person.token);
  offset = 0;
  await db.client.user.update({
    where: { id: other.id },
    data: { status: "disabled" },
  });
  await refused(401, other.token);
  await revoke(person);
  await refused(401, person.token);
  expect(api.stats().opened).toBe(0);
  expect(api.stats().active).toBe(0);
});

test("T13/T14 xDrip ingestion is announced and duplicates are not", async () => {
  const api = await startApi();
  await worker();
  const person = await account(api);
  const { secret } = await data(
    await call(api, "/glucose/sources", {
      method: "POST",
      token: person.token,
    }),
  );
  const client = await opened(api, person);
  const first = sgvEntry(Date.now() - 600_000, 111);
  const upload = async (entries: object[]) => {
    const response = await call(api, "/glucose/xdrip/v1/entries", {
      method: "POST",
      headers: {
        "api-secret": createHash("sha1").update(String(secret)).digest("hex"),
      },
      body: entries,
    });
    expect(response.status).toBe(200);
  };
  await upload([first]);
  await client.sees("1");
  await upload([first]);
  const key = randomUUID();
  const same = { externalId: randomUUID(), measuredAt: "2026-12-20T10:00:00Z" };
  await record(api, person, key, same);
  await client.sees("2");
  await record(api, person, key, same);
  await upload([first, sgvEntry(Date.now() - 300_000, 112)]);
  await client.sees("3");
  expect(client.revisions()).toEqual(["1", "2", "3"]);
  expect((await readings(api, person)).meta.revision).toBe("3");
});

test("T15/T16/T38/T39 repeated, late and invalid notifications change nothing", async () => {
  const api = await startApi();
  const person = await account(api);
  await record(api, person);
  const id = await streamId(person);
  await db.client.glucoseStream.update({
    where: { id },
    data: { revision: 9007199254740993n },
  });
  const client = await opened(api, person);
  await announce(id, "5");
  await client.sees("5");
  await announce(id, "5");
  await announce(id, "3");
  for (const invalid of [
    { version: 2 },
    { revision: 9 },
    { revision: "9\n\nevent: forged" },
    { occurredAt: "x" },
    { value: "123" },
  ])
    await announce(id, "9", invalid);
  await admin.publish(`${prefix}:glucose.changed`, "not json");
  await announce(id, "9007199254740993");
  await client.sees("9007199254740993");
  expect(client.revisions()).toEqual(["5", "9007199254740993"]);
  expect(client.text()).not.toContain("forged");
  expect(api.stats()).toMatchObject({ invalid: 6, stale: 2, received: 10 });
  expect((await readings(api, person)).meta.revision).toBe("9007199254740993");
});

test("T17/T18/T34/T42 owners are isolated across replicas and nothing leaks", async () => {
  const [one, two] = await Promise.all([startApi(), startApi()]);
  await worker();
  const [a, b] = await Promise.all([account(one), account(one)]);
  const [a1, a2, b1, b2] = await Promise.all([
    opened(one, a),
    opened(two, a),
    opened(one, b),
    opened(two, b),
  ]);
  await Promise.all([record(one, a), record(two, a), record(two, a)]);
  await Promise.all([a1.sees("3"), a2.sees("3")]);
  expect([...b1.revisions(), ...b2.revisions()]).toEqual([]);
  await record(one, b);
  await Promise.all([b1.sees("1"), b2.sees("1")]);
  a1.close();
  await until(() => one.stats().active === 1, "disconnected");
  const back = await opened(two, a);
  await record(one, a);
  await Promise.all([a2.sees("4"), back.sees("4")]);
  expect(back.revisions()).toEqual(["4"]);
  expect(b1.revisions()).toEqual(["1"]);

  const session = await db.client.session.findFirstOrThrow({
    where: { userId: a.id },
  });
  const sent = [a1, a2, b1, b2, back].map((client) => client.text()).join();
  await Promise.all([one.close(), two.close()]);
  for (const secret of [
    a.id,
    b.id,
    a.email,
    a.token,
    a.refresh,
    session.id,
    await streamId(a),
    "123.4567",
    "mg/dL",
  ]) {
    expect(sent).not.toContain(secret);
    expect(logs.join("")).not.toContain(secret);
  }
  expect(logs.join("")).toContain("streams stopped");
});

test("T19/T22/T33 heartbeats are authorized and Last-Event-ID replays nothing", async () => {
  const api = await startApi({ EYVO_STREAM_HEARTBEAT_MS: "150" });
  const person = await account(api);
  await record(api, person);
  const client = await stream(api, person.token, { "Last-Event-ID": "0" });
  await until(
    () => client.text().split(": heartbeat\n\n").length > 3,
    "heartbeats",
  );
  expect(client.frames().slice(1)).toEqual(
    client.frames().slice(1).fill(": heartbeat"),
  );
  // No event follows: only the periodic check can notice it.
  await revoke(person);
  await client.end(2000);
  expect(client.clean()).toBe(true);
  expect(api.stats().closed).toEqual({ unauthorized: 1 });
});

test("T20 the stream ends when the access token expires", async () => {
  const api = await startApi();
  const person = await account(api);
  offset = 595_000;
  const client = await opened(api, person);
  const startedAt = performance.now();
  await client.end(8000);
  expect(performance.now() - startedAt).toBeLessThan(6000);
  expect(client.clean()).toBe(true);
  expect(client.frames()).toHaveLength(1);
  expect(api.stats().closed).toEqual({ expired: 1 });
});

test("T21 a revoked session or a disabled user receives nothing else", async () => {
  const api = await startApi();
  const [person, other] = await Promise.all([account(api), account(api)]);
  await Promise.all([record(api, person), record(api, other)]);
  const [client, second] = await Promise.all([
    opened(api, person),
    opened(api, other),
  ]);
  const logout = await call(api, "/auth/logout", {
    method: "POST",
    token: person.token,
  });
  expect(logout.ok).toBe(true);
  await db.client.user.update({
    where: { id: other.id },
    data: { status: "disabled" },
  });
  await announce(await streamId(person), "2");
  await announce(await streamId(other), "2");
  await Promise.all([client.end(), second.end()]);
  expect([...client.revisions(), ...second.revisions()]).toEqual([]);
});

test("T23/T37 without PostgreSQL streams end, and new ones are refused", async () => {
  const api = await startApi({ EYVO_STREAM_HEARTBEAT_MS: "200" });
  const person = await account(api);
  const client = await opened(api, person);
  databaseRelay.set(false);
  await client.end(8000);
  expect(api.stats().closed).toEqual({ authorization_unavailable: 1 });
  const refused = await stream(api, person.token);
  expect(refused.status).toBe(503);
  expect((await call(api, "/health/ready")).status).toBe(503);
  expect((await call(api, "/health/live")).status).toBe(200);
  databaseRelay.set(true);
  await until(
    async () => (await stream(api, person.token)).status === 200,
    "recovery",
  );
});

test("T24/T25/T26 three streams per session, whatever the replica", async () => {
  const [one, two] = await Promise.all([startApi(), startApi()]);
  const person = await account(one);
  const burst = await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      stream(i % 2 ? one : two, person.token),
    ),
  );
  const accepted = burst.filter(({ status }) => status === 200);
  expect(accepted).toHaveLength(3);
  const denied = burst.find(({ status }) => status !== 200);
  expect(denied).toMatchObject({
    status: 429,
    headers: { "retry-after": "30" },
  });
  await denied?.end();
  expect(denied?.text()).toContain("STREAM_LIMIT_REACHED");
  // Another session of the same person has its own places.
  await opened(one, await login(one, person.email));
  accepted[0]?.close();
  await until(
    async () => (await stream(two, person.token)).status === 200,
    "place released",
  );
  expect((await stream(one, person.token)).status).toBe(429);
});

test("T45/T46 a lease outlives neither its process nor its renewal", async () => {
  const url = `redis://127.0.0.1:${redisRelay.port}`;
  const settings = { prefix, limit: 1, ttlMs: 3000 };
  const doomed = createRedisLeases(url, settings, () => undefined);
  const survivor = createRedisLeases(
    redis?.getConnectionUrl() ?? "",
    settings,
    () => undefined,
  );
  cleanups.push(() => Promise.all([doomed.close(), survivor.close()]));
  // A failure is not a refusal: only null means that the place is taken.
  const acquire = (leases: typeof doomed, onLost = () => undefined as void) =>
    leases.acquire("session", onLost);
  let lost = 0;
  let release: (() => void) | null = null;
  await until(
    async () =>
      (release ??= await acquire(doomed, () => void lost++).catch(() => null)),
    "first lease",
  );
  // Renewed well beyond its duration.
  const heldUntil = performance.now() + 4000;
  await until(async () => {
    expect(await acquire(survivor)).toBeNull();
    return performance.now() > heldUntil;
  }, "renewals");
  expect(lost).toBe(0);
  // The process can no longer reach Redis, as when it is killed.
  redisRelay.set(false);
  const cutAt = performance.now();
  let next: (() => void) | null = null;
  await until(async () => (next ??= await acquire(survivor)), "expired lease");
  expect(performance.now() - cutAt).toBeLessThan(4500);
  await until(() => lost === 1, "owner told");
  // Its late release must not take the place of somebody else.
  redisRelay.set(true);
  (release as (() => void) | null)?.();
  expect(await acquire(survivor)).toBeNull();
  (next as (() => void) | null)?.();
  (next as (() => void) | null)?.();
  await until(async () => (await acquire(survivor)) !== null, "released");
});

test("places come back after an outage, and a silent cut is noticed", async () => {
  const api = await startApi();
  const person = await account(api);
  const fill = () => Promise.all([1, 2, 3].map(() => opened(api, person)));
  const first = await fill();
  redisRelay.set(false);
  await Promise.all(first.map((client) => client.end(3000)));
  redisRelay.set(true);
  // Well before the 30 seconds of the leases that could not be released.
  await until(async () => {
    const client = await stream(api, person.token);
    client.close();
    return client.status === 200;
  }, "places");
  await until(() => api.stats().active === 0, "closed");
  await until(
    async () => (await admin.keys(`${prefix}:stream:*`)).length === 0,
    "released",
  );
  const second = await fill();
  // No reset and no end reach the API: only its own checks can notice.
  redisRelay.mute();
  await Promise.all(second.map((client) => client.end(15_000)));
  await until(
    async () => {
      const client = await stream(api, person.token);
      client.close();
      return client.status === 200;
    },
    "recovered from the silent cut",
    10_000,
  );
}, 60_000);

test("T46 the stream ends when its place cannot be renewed", async () => {
  const api = await startApi({ EYVO_STREAM_LEASE_MS: "1000" });
  const person = await account(api);
  const client = await opened(api, person);
  const [key] = await admin.keys(`${prefix}:stream:lease:*`);
  expect(key).toBeDefined();
  await admin.del(String(key));
  await client.end(2000);
  expect(api.stats().closed).toEqual({ lease_lost: 1 });
});

test("T35/T36 without Redis only the streams stop, and they come back", async () => {
  const api = await startApi();
  await worker();
  const person = await account(api);
  const client = await opened(api, person);
  redisRelay.set(false);
  await client.end(3000);
  expect(api.stats().closed).toEqual({ events_unavailable: 1 });
  const refused = await stream(api, person.token);
  expect(refused.status).toBe(503);
  await refused.end();
  expect(refused.text()).toContain("DEPENDENCY_UNAVAILABLE");
  await record(api, person);
  expect((await readings(api, person)).meta.revision).toBe("1");
  expect((await call(api, "/health/ready")).status).toBe(200);
  redisRelay.set(true);
  await until(() => api.listening(), "subscriber back");
  let back: EventClient | undefined;
  await until(async () => {
    back = await stream(api, person.token);
    return back.status === 200;
  }, "stream back");
  await record(api, person);
  await back?.sees("2");
});

test("T30 a write between the two reads of a page is in neither", async () => {
  const api = await startApi();
  const person = await account(api);
  await record(api, person);
  const scope = { ownerId: person.id, limit: 10, from: null, to: null };
  const page = await db.snapshot(async (tx) => {
    const work = createGlucoseSnapshotPorts(tx);
    const before = await work.indexReadings(scope, 10, null);
    await record(api, person);
    return { before, revision: await work.showRevision(person.id) };
  });
  expect(page.before).toHaveLength(1);
  expect(page.revision).toBe(1n);
  expect((await readings(api, person)).meta.revision).toBe("2");
});

test("T30/T43 the revision always belongs to the data of the same page", async () => {
  const api = await startApi();
  const person = await account(api);
  let writing = true;
  const writer = (async () => {
    for (let count = 0; count < 40; count++) await record(api, person);
    writing = false;
  })();
  let reads = 0;
  while (writing) {
    const page = await readings(api, person, "?limit=100");
    // Each reading advances the revision by one.
    expect(page.data).toHaveLength(Number(page.meta.revision));
    reads++;
  }
  await writer;
  expect(reads).toBeGreaterThan(5);
  const page = await readings(api, person, "?limit=30");
  expect(Object.keys(page.meta).sort()).toEqual([
    "pagination",
    "requestId",
    "revision",
  ]);
  const cursor = encodeURIComponent(String(page.meta.pagination.nextCursor));
  const rest = await readings(api, person, `?limit=30&cursor=${cursor}`);
  expect([page.data.length, rest.data.length]).toEqual([30, 10]);
  expect(rest.meta.pagination.nextCursor).toBeNull();
  // The revision is the one of the stream, not of the filter.
  const none = await readings(api, person, "?from=2030-01-01T00:00:00Z");
  expect(none).toMatchObject({ data: [], meta: { revision: "40" } });
});

/** Connects the reference client to a real API. */
function follow(api: Api, person: Person, beforeRead = async () => {}) {
  const streams: EventClient[] = [];
  const mirror = new GlucoseMirror({
    read: async () => {
      const page = await readings(api, person, "?limit=100");
      await beforeRead();
      return { revision: BigInt(page.meta.revision), data: page.data };
    },
    listen: async ({ ready, changed }) => {
      const client = await stream(api, person.token);
      if (client.status === 401) throw new AccessDenied();
      if (client.status !== 200) throw new Error(`HTTP ${client.status}`);
      streams.push(client);
      // Stopped while it was connecting.
      if (mirror.stopped) client.close();
      let seen = 0;
      await until(
        () => {
          const frames = client.frames();
          for (; seen < frames.length; seen++) {
            const frame = String(frames[seen]);
            if (frame.startsWith("event: ready")) ready();
            const id = /^event: glucose\.changed\nid: (\d+)/.exec(frame)?.[1];
            if (id) changed(BigInt(id));
          }
          return client.ended();
        },
        "stream",
        60_000,
      );
    },
    renew: async () => false,
    wait: async () => undefined,
    random: () => 0,
  });
  const running = mirror.run();
  cleanups.push(async () => {
    mirror.stopped = true;
    for (const client of streams) client.close();
    await running;
  });
  return mirror;
}

const shown = (mirror: GlucoseMirror) =>
  (mirror.current?.data as unknown[] | undefined)?.length;

test("T31 a change during the first read converges", async () => {
  const api = await startApi();
  await worker();
  const person = await account(api);
  await record(api, person);
  let reads = 0;
  let release = () => undefined as void;
  const barrier = new Promise<void>((resolve) => (release = resolve));
  const mirror = follow(api, person, async () => {
    // The first answer has already been produced, with revision 1.
    if (++reads === 1) await barrier;
  });
  await until(() => reads === 1, "first read");
  await record(api, person);
  await until(() => api.stats().received >= 2, "both announced");
  release();
  await until(() => shown(mirror) === 2 && !mirror.outdated, "converged");
  expect(mirror.current?.revision).toBe(2n);
});

test("T32 a lost notification is found by the periodic read", async () => {
  const api = await startApi();
  const person = await account(api);
  const mirror = follow(api, person);
  await until(() => mirror.current?.revision === 0n, "first read");
  // There is no worker: nothing announces this reading.
  await record(api, person);
  expect(shown(mirror)).toBe(0);
  await mirror.sync();
  expect(mirror.current?.revision).toBe(1n);
  expect(shown(mirror)).toBe(1);
});

test("T47 opening while the first reading is stored never misses it", async () => {
  const api = await startApi();
  await worker();
  const people = await Promise.all(
    Array.from({ length: 8 }, () => account(api)),
  );
  const mirrors = await Promise.all(
    people.map(async (person) => {
      const mirror = follow(api, person);
      await record(api, person);
      return mirror;
    }),
  );
  await until(
    () => mirrors.every((mirror) => mirror.current?.revision === 1n),
    "every client converged",
  );
});

test("T40 the server stops in time with open streams", async () => {
  const running = await start(configuration());
  const { port } = running.server.address() as AddressInfo;
  const api = { url: `http://127.0.0.1:${port}/api/v1` } as Api;
  const person = await account(api);
  await until(
    async () => (await stream(api, person.token)).status === 200,
    "stream",
  );
  const client = await opened(api, person);
  const startedAt = performance.now();
  await Promise.all([running.shutdown(), running.shutdown()]);
  expect(performance.now() - startedAt).toBeLessThan(3000);
  await client.end();
  expect(client.clean()).toBe(true);
  expect(running.server.listening).toBe(false);
  expect(await admin.keys(`${prefix}:stream:*`)).toEqual([]);
});

test("T41 repeated cycles leave nothing in the process or in Redis", async () => {
  const api = await startApi();
  const person = await account(api);
  for (let cycle = 1; cycle <= 15; cycle++) {
    const clients = await Promise.all([1, 2, 3].map(() => opened(api, person)));
    for (const client of clients) client.close();
    await until(() => api.stats().active === 0, "closed");
    await until(
      async () => (await admin.keys(`${prefix}:stream:*`)).length === 0,
      "leases released",
    );
  }
  expect(api.stats()).toMatchObject({
    opened: 45,
    closed: { client_closed: 45 },
    refused: {},
  });
});

test("T44 the reference proxy delivers each event as it happens", async () => {
  // Docker Desktop reaches the loopback of the host; Linux needs the bridge.
  const api = await startApi(
    { EYVO_STREAM_HEARTBEAT_MS: "300" },
    process.platform === "linux" ? "0.0.0.0" : "127.0.0.1",
  );
  const name = `eyvo-proxy-${randomUUID()}`;
  const docker = (...args: string[]) =>
    execFileSync("docker", args, { encoding: "utf8", stdio: "pipe" });
  const proxy = spawn(
    "docker",
    [
      ...["run", "--rm", "-i", "--name", name, "-p", "127.0.0.1::8080"],
      "--add-host=host.docker.internal:host-gateway",
      "nginx:1.28-alpine",
      ...["sh", "-c", "cat > /etc/nginx/nginx.conf; nginx -g 'daemon off;'"],
    ],
    { stdio: ["pipe", "ignore", "ignore"] },
  );
  cleanups.push(async () => {
    if (proxy.exitCode !== null) return;
    const exited = once(proxy, "exit");
    docker("rm", "-f", name);
    await exited;
  });
  proxy.stdin.end(
    readFileSync("proxy/nginx.conf", "utf8").replaceAll(
      ":3310",
      `:${api.port}`,
    ),
  );
  let address = "";
  await until(
    () => {
      try {
        address = docker("port", name, "8080").trim();
      } catch {
        // The image may still be downloading.
      }
      return address;
    },
    "proxy container",
    60_000,
  );
  const proxied = { ...api, url: `http://${address}/api/v1` };
  await until(
    async () => (await call(proxied, "/health/live").catch(() => null))?.ok,
    "proxy",
  );
  const person = await account(proxied);
  await record(proxied, person);
  const client = await stream(proxied, person.token, {
    "Accept-Encoding": "gzip",
  });
  expect(client.status).toBe(200);
  expect(client.headers["content-encoding"]).toBeUndefined();
  await client.ready();
  await until(() => client.text().includes(": heartbeat"), "heartbeat");
  const startedAt = performance.now();
  await announce(await streamId(person), "7");
  await client.sees("7");
  expect(performance.now() - startedAt).toBeLessThan(1000);
  expect(client.ended()).toBe(false);
  client.close();
  await until(() => api.stats().active === 0, "closed through the proxy");
}, 90_000);
