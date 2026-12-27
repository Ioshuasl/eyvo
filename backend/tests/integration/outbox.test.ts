import { randomUUID } from "node:crypto";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import {
  RedisContainer,
  type StartedRedisContainer,
} from "@testcontainers/redis";
import { Queue } from "bullmq";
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
import { requeueFailed, startWorker } from "../../src/bootstrap/worker.js";
import { createDatabase } from "../../src/infra/database/database.js";
import {
  createJobConsumer,
  createJobPublisher,
} from "../../src/infra/queue/job_queue.js";
import {
  createGlucoseDelivery,
  createGlucoseIngestPorts,
} from "../../src/packages/glucose/glucose_module.js";
import type {
  ChangeNotification,
  ChangeNotifier,
  DeliveryQueue,
} from "../../src/packages/glucose/ports/glucose_delivery.js";
import { GlucoseReadingIngestService } from "../../src/packages/glucose/services/glucose_reading_ingest_service.js";
import { prismaMigration } from "../fixtures/migrate.js";
import { tcpSwitch } from "../fixtures/tcp_switch.js";

let postgres: StartedPostgreSqlContainer | undefined;
let redis: StartedRedisContainer | undefined;
let db: ReturnType<typeof createDatabase>;
let url: string;
let admin: Redis;
let subscriber: Redis;
let relay: Awaited<ReturnType<typeof tcpSwitch>>;
let databaseRelay: Awaited<ReturnType<typeof tcpSwitch>>;
let prefix: string;
let heard: ChangeNotification[];
let logs: string[];
let time: number;
const cleanups: (() => Promise<unknown>)[] = [];

const clock = () => new Date(time);
const logger = () =>
  pino({ base: null }, { write: (line: string) => void logs.push(line) });

beforeAll(async () => {
  [postgres, redis] = await Promise.all([
    new PostgreSqlContainer("postgres:17-alpine").start(),
    new RedisContainer("redis:7-alpine").start(),
  ]);
  url = postgres.getConnectionUri();
  prismaMigration(url, "migrate", "deploy");
  db = createDatabase(url);
  admin = new Redis(redis.getConnectionUrl());
  subscriber = new Redis(redis.getConnectionUrl());
  subscriber.on("pmessage", (_pattern, _channel, message) => {
    heard.push(JSON.parse(message) as ChangeNotification);
  });
  await subscriber.psubscribe("*:glucose.changed");
  relay = await tcpSwitch(redis.getHost(), redis.getPort());
  databaseRelay = await tcpSwitch(postgres.getHost(), postgres.getPort());
});

afterAll(async () => {
  admin?.disconnect();
  subscriber?.disconnect();
  await relay?.close();
  await databaseRelay?.close();
  await db?.close();
  await Promise.all([postgres?.stop(), redis?.stop()]);
});

beforeEach(async () => {
  prefix = `t-${randomUUID().slice(0, 8)}`;
  heard = [];
  logs = [];
  time = Date.parse("2026-12-23T12:00:00.000Z");
  relay.set(true);
  databaseRelay.set(true);
  await db.client.glucoseOutboxEvent.deleteMany();
});

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  await admin.flushall();
});

/** Stores readings through the real ingestion, producing their events. */
async function ingest(size: number) {
  const owner = await db.client.user.create({
    data: { emailNormalized: `${randomUUID()}@example.invalid` },
    select: { id: true },
  });
  const source = await db.client.glucoseSource.create({
    data: { ownerId: owner.id, kind: "xdrip", sourceKey: randomUUID() },
    select: { id: true },
  });
  const credential = await db.client.glucoseSourceCredential.create({
    data: {
      ownerId: owner.id,
      sourceId: source.id,
      tokenHash: Uint8Array.from(Buffer.alloc(32, randomUUID())),
      createdAt: clock(),
    },
    select: { id: true },
  });
  const service = new GlucoseReadingIngestService(
    (work) => db.transaction((tx) => work(createGlucoseIngestPorts(tx))),
    clock,
  );
  await service.execute(
    { ownerId: owner.id, sourceId: source.id, credentialId: credential.id },
    Array.from({ length: size }, (_, index) => ({
      externalId: `sgv:${index}`,
      measuredAt: new Date(time - index * 1000),
      value: "111",
      unit: "mg/dL" as const,
      trend: null,
    })),
    [],
    randomUUID(),
  );
  return owner.id;
}

const deliveries = () => db.client.glucoseOutboxDelivery.findMany();
const statuses = async () =>
  (await deliveries()).map((delivery) => delivery.status);

async function until(check: () => Promise<boolean> | boolean, ms = 15_000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error("Condition not reached");
    await new Promise((done) => setTimeout(done, 50));
  }
}

const allProcessed = async () =>
  (await statuses()).every((status) => status === "processed");

async function worker(overrides: NodeJS.ProcessEnv = {}) {
  const instance = await startWorker(
    {
      DATABASE_URL: url,
      REDIS_URL: `redis://127.0.0.1:${relay.port}`,
      EYVO_QUEUE_PREFIX: prefix,
      EYVO_OUTBOX_POLL_MS: "50",
      EYVO_OUTBOX_RECONCILE_MS: "500",
      ...overrides,
    },
    logger(),
  );
  cleanups.push(() => instance.shutdown());
  return instance;
}

/** The use cases with a controllable clock, queue and notifier. */
function parts(queue: DeliveryQueue, notifier?: ChangeNotifier) {
  const sent: ChangeNotification[] = [];
  return {
    sent,
    ...createGlucoseDelivery(
      db.client,
      queue,
      notifier ?? { notify: async (item) => void sent.push(item) },
      { batch: 100, leaseMs: 30_000, reconcileMs: 60_000 },
      clock,
    ),
  };
}

const recording = () => {
  const ids: string[] = [];
  return {
    ids,
    publish: async (batch: readonly string[]) => void ids.push(...batch),
  };
};

test("F3-T22: publishes, announces and records one receipt per event", async () => {
  await ingest(3);
  const instance = await worker();
  await until(allProcessed);
  const events = await db.client.glucoseOutboxEvent.findMany();
  expect(heard.map((item) => item.eventId).sort()).toEqual(
    events.map((event) => event.id).sort(),
  );
  expect(heard.map((item) => item.revision).sort()).toEqual(["1", "2", "3"]);
  expect(Object.keys(heard[0] ?? {}).sort()).toEqual([
    "eventId",
    "occurredAt",
    "revision",
    "streamId",
    "version",
  ]);
  expect((await deliveries()).map((delivery) => delivery.attempts)).toEqual([
    1, 1, 1,
  ]);
  expect(instance.counters.processed).toBe(3);
});

test("F3-T23/T24: keeps events while Redis is away and delivers them after", async () => {
  relay.set(false);
  const instance = await worker();
  await ingest(2);
  await until(() => instance.counters.publishFailed > 0);
  expect(await statuses()).toEqual(["pending", "pending"]);
  expect(await db.client.glucoseReading.count()).toBeGreaterThanOrEqual(2);
  relay.set(true);
  await until(allProcessed, 40_000);
  expect(new Set(heard.map((item) => item.eventId)).size).toBe(2);
}, 60_000);

test("F3-T25: a failure between publishing and confirming only repeats the job", async () => {
  await ingest(1);
  const queue = recording();
  let fail = true;
  const delivery = parts({
    publish: async (ids) => {
      await queue.publish(ids);
      if (fail) throw new Error("connection lost after publishing");
    },
  });
  expect(await delivery.dispatch()).toEqual({
    status: "unavailable",
    count: 1,
  });
  expect(await statuses()).toEqual(["pending"]);
  fail = false;
  expect(await delivery.dispatch()).toEqual({ status: "published", count: 0 });
  time += 60_000;
  await delivery.dispatch();
  expect(queue.ids).toHaveLength(2);
  expect(new Set(queue.ids).size).toBe(1);
  const [id = ""] = queue.ids;
  expect(await delivery.process(id)).toBe("processed");
  expect(await delivery.process(id)).toBe("skipped");
  expect(delivery.sent).toHaveLength(1);
});

test("F3-T26: concurrent dispatchers never claim the same delivery", async () => {
  await ingest(250);
  const first = recording();
  const second = recording();
  const one = parts(first);
  const two = parts(second);
  await Promise.all([one.dispatch(), two.dispatch(), one.dispatch()]);
  const ids = [...first.ids, ...second.ids];
  expect(ids).toHaveLength(250);
  expect(new Set(ids).size).toBe(250);
});

test("F3-T27/T28: retries with backoff and then keeps a dead letter", async () => {
  await ingest(1);
  const queue = recording();
  const broken = parts(queue, {
    notify: () => Promise.reject(new Error("synthetic")),
  });
  await broken.dispatch();
  const [id = ""] = queue.ids;
  for (let attempt = 1; attempt <= 5; attempt++) {
    const outcome = await broken.process(id);
    expect(outcome).toBe(attempt < 5 ? "retry" : "failed");
    const [row] = await deliveries();
    expect(row?.attempts).toBe(attempt);
    if (attempt < 5) {
      const delay = (row?.nextAttemptAt.getTime() ?? 0) - time;
      expect(delay).toBeGreaterThanOrEqual(2000 * 2 ** (attempt - 1));
      expect(delay).toBeLessThan(2500 * 2 ** (attempt - 1) + 1);
      // Not due yet, so no dispatcher takes it.
      expect((await broken.dispatch()).count).toBe(0);
      time += delay;
      expect((await broken.dispatch()).count).toBe(1);
    }
  }
  expect(await deliveries()).toMatchObject([
    { status: "failed", errorCode: "NOTIFY_FAILED" },
  ]);
  expect(await broken.stats()).toMatchObject({ failed: 1, pending: 0 });
  time += 3_600_000;
  expect((await broken.dispatch()).count).toBe(0);
  expect(await broken.process(id)).toBe("skipped");

  const [before] = await db.client.glucoseOutboxEvent.findMany();
  expect(
    await requeueFailed(
      { DATABASE_URL: url, REDIS_URL: "redis://127.0.0.1:1" },
      logger(),
    ),
  ).toBe(1);
  expect(await deliveries()).toMatchObject([
    { status: "pending", attempts: 0, reprocessCount: 1, errorCode: null },
  ]);
  expect(logs.join("")).toContain(String(before?.id));
});

test("an unsupported contract version fails at once", async () => {
  await ingest(1);
  await db.client.glucoseOutboxEvent.updateMany({ data: { schemaVersion: 2 } });
  const queue = recording();
  const delivery = parts(queue);
  await delivery.dispatch();
  expect(await delivery.process(queue.ids[0] ?? "")).toBe("failed");
  expect(await deliveries()).toMatchObject([
    { errorCode: "UNSUPPORTED_EVENT", attempts: 1 },
  ]);
  expect(delivery.sent).toEqual([]);
});

test("F3-T29: losing the receipt repeats the same eventId, never a new fact", async () => {
  await ingest(1);
  await db.client.$executeRawUnsafe(`
    CREATE FUNCTION lose_receipt() RETURNS trigger AS $$
    BEGIN RAISE EXCEPTION 'synthetic crash'; END $$ LANGUAGE plpgsql
  `);
  await db.client.$executeRawUnsafe(`
    CREATE TRIGGER lose_receipt BEFORE UPDATE ON glucose_outbox_deliveries
    FOR EACH ROW WHEN (NEW.status = 'processed')
    EXECUTE FUNCTION lose_receipt()
  `);
  const queue = recording();
  const delivery = parts(queue);
  await delivery.dispatch();
  const [id = ""] = queue.ids;
  try {
    await expect(delivery.process(id)).rejects.toThrow();
  } finally {
    await db.client.$executeRawUnsafe(
      "DROP TRIGGER lose_receipt ON glucose_outbox_deliveries",
    );
    await db.client.$executeRawUnsafe("DROP FUNCTION lose_receipt");
  }
  time += 60_000;
  expect((await delivery.dispatch()).count).toBe(1);
  expect(await delivery.process(id)).toBe("processed");
  expect(delivery.sent).toHaveLength(2);
  expect(delivery.sent[0]).toEqual(delivery.sent[1]);
});

test("F3-T40: publishes again the jobs that Redis lost", async () => {
  await ingest(3);
  const publisher = createJobPublisher(
    redis?.getConnectionUrl() ?? "",
    "glucose-outbox",
    prefix,
    () => undefined,
  );
  cleanups.push(() => publisher.close());
  // Published with no worker running, then the whole queue disappears.
  const delivery = parts(publisher);
  time = Date.now() - 1000;
  await db.client.glucoseOutboxDelivery.updateMany({
    data: { nextAttemptAt: clock() },
  });
  expect((await delivery.dispatch()).count).toBe(3);
  expect(await statuses()).toEqual(Array(3).fill("published"));
  await admin.flushall();
  await db.client.glucoseOutboxDelivery.updateMany({
    data: { nextAttemptAt: new Date() },
  });
  await worker();
  await until(allProcessed);
  expect(new Set(heard.map((item) => item.eventId)).size).toBe(3);
});

test("F3-T30/T34: stops cleanly and a new worker resumes the pending events", async () => {
  const first = await worker();
  await first.shutdown();
  await first.shutdown();
  await ingest(4);
  expect(await statuses()).toEqual(Array(4).fill("pending"));
  await worker();
  await until(allProcessed);
  expect(heard).toHaveLength(4);
});

test("F3.1.1: closing waits for the active job and records it", async () => {
  if (!redis) throw new Error("Redis missing");
  const target = redis.getConnectionUrl();
  let started = false;
  let release = () => {};
  const consumer = createJobConsumer(
    target,
    "drain",
    prefix,
    () =>
      new Promise<void>((resolve) => {
        started = true;
        release = resolve;
      }),
    () => {},
  );
  const publisher = createJobPublisher(target, "drain", prefix, () => {});
  const connection = new Redis(target);
  const queue = new Queue("drain", { connection, prefix });
  cleanups.push(async () => {
    await queue.close();
    connection.disconnect();
    await publisher.close();
  });
  await publisher.publish(["job-1"]);
  await until(() => started);
  let closed = false;
  const closing = consumer.close().then(() => (closed = true));
  await new Promise((done) => setTimeout(done, 300));
  expect(closed).toBe(false);
  release();
  await closing;
  // Nothing is left locked in Redis, which would block a republication.
  expect(await queue.getJobCounts("active", "waiting", "failed")).toEqual({
    active: 0,
    waiting: 0,
    failed: 0,
  });
});

test("F3.2: a closed consumer never opens a connection again", async () => {
  const target = `redis://127.0.0.1:${relay.port}`;
  let handled = 0;
  const publisher = createJobPublisher(target, "closed", prefix, () => {});
  const consumers = Array.from({ length: 6 }, () =>
    createJobConsumer(
      target,
      "closed",
      prefix,
      async () => void handled++,
      () => {},
    ),
  );
  await Promise.all(consumers.map((consumer) => consumer.ready()));
  await publisher.publish(["job-1"]);
  await until(() => handled === 1);
  await publisher.close();
  relay.set(false);
  // BullMQ gives up on its blocked fetch at different moments: close around it.
  await Promise.all(
    consumers.map(async (consumer, index) => {
      await new Promise((done) => setTimeout(done, 1500 * index));
      await consumer.close();
    }),
  );
  // A connection attempt already under way when closing may still arrive.
  await new Promise((done) => setTimeout(done, 500));
  const attempts = relay.attempts();
  relay.set(true);
  await new Promise((done) => setTimeout(done, 8000));
  expect(relay.attempts()).toBe(attempts);
}, 60_000);

test("shuts down while Redis is unreachable", async () => {
  relay.set(false);
  const instance = await worker();
  await ingest(1);
  await until(() => instance.counters.redisErrors > 0);
  await instance.shutdown();
  expect(await statuses()).toEqual(["pending"]);
}, 30_000);

test("F3.2: a worker that loses Redis while running resumes by itself", async () => {
  const instance = await worker();
  await ingest(2);
  await until(allProcessed);
  relay.set(false);
  await ingest(3);
  await until(() => instance.counters.publishFailed > 0);
  expect((await statuses()).sort()).toEqual([
    ...Array<string>(3).fill("pending"),
    ...Array<string>(2).fill("processed"),
  ]);
  relay.set(true);
  await until(allProcessed, 40_000);
  await until(() => new Set(heard.map((item) => item.eventId)).size === 5);
}, 60_000);

test("F3.2: a worker that loses PostgreSQL while running resumes, and can stop without it", async () => {
  const viaRelay = new URL(url);
  viaRelay.hostname = "127.0.0.1";
  viaRelay.port = String(databaseRelay.port);
  const instance = await worker({ DATABASE_URL: viaRelay.href });
  await ingest(2);
  await until(allProcessed);
  databaseRelay.set(false);
  await until(() => instance.counters.errors > 0);
  const failure = logs.find((line) => line.includes("outbox tick failed"));
  expect(JSON.parse(failure ?? "{}")).toMatchObject({
    error: "DependencyUnavailable",
  });
  expect(logs.join("")).not.toMatch(/postgres(ql)?:|127\.0\.0\.1/);
  await ingest(3);
  expect((await statuses()).sort()).toEqual([
    ...Array<string>(3).fill("pending"),
    ...Array<string>(2).fill("processed"),
  ]);
  databaseRelay.set(true);
  await until(allProcessed, 40_000);
  await until(() => new Set(heard.map((item) => item.eventId)).size === 5);
  databaseRelay.set(false);
  const errors = instance.counters.errors;
  await until(() => instance.counters.errors > errors);
  const startedAt = Date.now();
  await instance.shutdown();
  expect(Date.now() - startedAt).toBeLessThan(10_000);
}, 60_000);

test("F3.2: a job that outlives the drain is abandoned and another worker recovers it", async () => {
  if (!redis) throw new Error("Redis missing");
  await ingest(1);
  let started = false;
  const stuck = createJobConsumer(
    redis.getConnectionUrl(),
    "glucose-outbox",
    prefix,
    () => {
      started = true;
      return new Promise<void>(() => undefined);
    },
    () => undefined,
  );
  const publisher = createJobPublisher(
    redis.getConnectionUrl(),
    "glucose-outbox",
    prefix,
    () => undefined,
  );
  cleanups.push(() => publisher.close());
  time = Date.now();
  await parts(publisher).dispatch();
  await until(() => started);
  const startedAt = Date.now();
  await stuck.close();
  const elapsed = Date.now() - startedAt;
  expect(elapsed).toBeGreaterThanOrEqual(4900);
  expect(elapsed).toBeLessThan(10_000);
  expect(await statuses()).toEqual(["published"]);
  // BullMQ looks for stalled jobs every 30 s: one check marks the job and a
  // later one frees it. Two checks (60 s) are usual; a third happens when a
  // check meets the throttle key of the previous one.
  await db.client.glucoseOutboxDelivery.updateMany({
    data: { nextAttemptAt: new Date() },
  });
  await worker();
  await until(allProcessed, 135_000);
  await until(() => heard.length === 1);
  expect(await row()).toMatchObject({ attempts: 1 });
}, 180_000);

/** A notifier that holds each call until the test releases it. */
function gated() {
  const calls: { release(): void; break(): void }[] = [];
  const notifier: ChangeNotifier = {
    notify: () =>
      new Promise<void>((release, reject) => {
        calls.push({ release, break: () => reject(new Error("synthetic")) });
      }),
  };
  return { calls, notifier };
}

/** One published delivery and an attempt that stopped inside its effect. */
async function stuckAttempt() {
  await ingest(1);
  const queue = recording();
  const gate = gated();
  const delivery = parts(queue, gate.notifier);
  await delivery.dispatch();
  const [id = ""] = queue.ids;
  const attempt = delivery.process(id);
  await until(() => gate.calls.length === 1);
  return { id, queue, gate, delivery, attempt };
}

const row = async () => (await deliveries())[0];

test("F3.1-T11/T12/T18: only one of two consumers owns the delivery", async () => {
  await ingest(1);
  const queue = recording();
  const gate = gated();
  const delivery = parts(queue, gate.notifier);
  await delivery.dispatch();
  const [id = ""] = queue.ids;
  const both = [delivery.process(id), delivery.process(id)];
  await until(() => gate.calls.length === 1);
  expect(await Promise.race(both)).toBe("skipped");
  gate.calls[0]?.release();
  expect((await Promise.all(both)).sort()).toEqual(["processed", "skipped"]);
  expect(await row()).toMatchObject({ attempts: 1, attemptToken: null });
  expect(gate.calls).toHaveLength(1);
});

for (const [name, finish] of [
  ["T13 conclude", "release"],
  ["T14 reschedule", "break"],
] as const) {
  test(`F3.1-${name}: a superseded attempt changes nothing`, async () => {
    const old = await stuckAttempt();
    time += 60_000;
    const current = old.delivery.process(old.id);
    await until(() => old.gate.calls.length === 2);
    const owned = await row();
    old.gate.calls[0]?.[finish]();
    expect(await old.attempt).toBe("stale");
    expect(await row()).toEqual(owned);
    old.gate.calls[1]?.release();
    expect(await current).toBe("processed");
  });
}

test("F3.1-T15: a superseded attempt cannot fail the delivery", async () => {
  await ingest(1);
  // Its fifth and last attempt, so that breaking it would be terminal.
  await db.client.glucoseOutboxDelivery.updateMany({ data: { attempts: 4 } });
  const queue = recording();
  const gate = gated();
  const delivery = parts(queue, gate.notifier);
  await delivery.dispatch();
  const [id = ""] = queue.ids;
  const attempt = delivery.process(id);
  await until(() => gate.calls.length === 1);
  // Ownership moves to someone else while this attempt is inside its effect.
  await db.client.glucoseOutboxDelivery.updateMany({
    data: { attemptToken: randomUUID() },
  });
  const owned = await row();
  gate.calls[0]?.break();
  expect(await attempt).toBe("stale");
  expect(await row()).toEqual(owned);
});

test("F3.1-T16/T17: an abandoned attempt is recovered after its lease", async () => {
  const crashed = await stuckAttempt();
  // The process dies here: nothing else is written by this attempt.
  const next = parts(crashed.queue);
  expect(await next.process(crashed.id)).toBe("skipped");
  time += 60_000;
  expect((await next.dispatch()).count).toBe(1);
  expect(await next.process(crashed.id)).toBe("processed");
  expect(await row()).toMatchObject({ attempts: 2 });
  crashed.gate.calls[0]?.break();
  expect(await crashed.attempt).toBe("stale");
  expect(await row()).toMatchObject({ status: "processed", errorCode: null });
});

test("F3.1-T20: abandoned attempts never pass the limit of five", async () => {
  await ingest(1);
  const queue = recording();
  const gate = gated();
  const delivery = parts(queue, gate.notifier);
  await delivery.dispatch();
  const [id = ""] = queue.ids;
  const abandoned = [];
  for (let attempt = 1; attempt <= 5; attempt++) {
    abandoned.push(delivery.process(id));
    await until(() => gate.calls.length === attempt);
    // Refused executions do not consume attempts.
    expect(await delivery.process(id)).toBe("skipped");
    time += 60_000;
  }
  expect(await delivery.process(id)).toBe("failed");
  expect(await delivery.process(id)).toBe("skipped");
  expect(await row()).toMatchObject({
    status: "failed",
    attempts: 5,
    errorCode: "ATTEMPTS_EXHAUSTED",
  });
  expect(gate.calls).toHaveLength(5);
  for (const call of gate.calls) call.release();
  expect(await Promise.all(abandoned)).toEqual(Array(5).fill("stale"));
  expect(await row()).toMatchObject({ status: "failed" });
});

test("F3.1-T21: manual reprocessing invalidates the earlier attempt", async () => {
  const old = await stuckAttempt();
  await db.client.glucoseOutboxDelivery.updateMany({
    data: { status: "failed", failedAt: clock() },
  });
  await requeueFailed(
    { DATABASE_URL: url, REDIS_URL: "redis://127.0.0.1:1" },
    logger(),
  );
  old.gate.calls[0]?.release();
  expect(await old.attempt).toBe("stale");
  expect(await row()).toMatchObject({ status: "pending", attempts: 0 });
});

test("F3.1-T23: a late consumer cannot reopen a processed delivery", async () => {
  const old = await stuckAttempt();
  time += 60_000;
  const next = parts(old.queue);
  expect(await next.process(old.id)).toBe("processed");
  const done = await row();
  old.gate.calls[0]?.break();
  expect(await old.attempt).toBe("stale");
  expect(await next.process(old.id)).toBe("skipped");
  expect(await row()).toEqual(done);
});

test("purges only processed events past the retention", async () => {
  await ingest(3);
  const queue = recording();
  const delivery = parts(queue);
  await delivery.dispatch();
  await delivery.process(queue.ids[0] ?? "");
  await delivery.purge(new Date(time - 1), 100);
  expect(await deliveries()).toHaveLength(3);
  await delivery.purge(new Date(time + 1), 100);
  expect(await statuses()).toEqual(["published", "published"]);
  expect(await db.client.glucoseOutboxEvent.count()).toBe(2);
});

test("F3.2: keeps an event while another consumer still has to receive it", async () => {
  await ingest(1);
  const queue = recording();
  const delivery = parts(queue);
  await delivery.dispatch();
  await delivery.process(queue.ids[0] ?? "");
  const [event] = await db.client.glucoseOutboxEvent.findMany();
  const other = await db.client.glucoseOutboxDelivery.create({
    data: {
      eventId: event?.id ?? "",
      consumer: "synthetic.other",
      nextAttemptAt: clock(),
    },
  });
  await delivery.purge(new Date(time + 1), 100);
  expect((await statuses()).sort()).toEqual(["pending", "processed"]);
  await db.client.glucoseOutboxDelivery.update({
    where: { id: other.id },
    data: { status: "processed", processedAt: clock() },
  });
  await delivery.purge(new Date(time + 1), 100);
  expect(await deliveries()).toEqual([]);
});

test("F3.2: a delivery concluded while being published stays concluded", async () => {
  await ingest(2);
  let done = "";
  const delivery = parts({
    publish: async (ids) => {
      done = ids[0] ?? "";
      await db.client.glucoseOutboxDelivery.update({
        where: { id: done },
        data: { status: "processed", processedAt: clock() },
      });
    },
  });
  expect(await delivery.dispatch()).toEqual({ status: "published", count: 2 });
  expect((await statuses()).sort()).toEqual(["processed", "published"]);
});

test("the worker drains a purge backlog larger than one batch", async () => {
  await ingest(1500);
  await ingest(1000);
  await db.client.glucoseOutboxDelivery.updateMany({
    data: { status: "processed", processedAt: new Date(0) },
  });
  await worker();
  await until(async () => (await db.client.glucoseOutboxEvent.count()) === 0);
}, 60_000);

test("F3-T32/T45: worker logs carry no clinical value or connection secret", async () => {
  await ingest(1);
  const instance = await worker();
  await until(allProcessed);
  await instance.shutdown();
  const output = logs.join("");
  expect(output).toContain('"msg":"outbox"');
  expect(output).not.toMatch(/"value"|sgv:|postgres:\/\/|redis:\/\//);
  expect(output).not.toMatch(/[:"]111[,"}]/);
});
