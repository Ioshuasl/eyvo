import { createHash, randomUUID } from "node:crypto";
import { gzipSync } from "node:zlib";
import SwaggerParser from "@apidevtools/swagger-parser";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import { pino } from "pino";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { createApp } from "../../src/app.js";
import { composeApi } from "../../src/bootstrap/api.js";
import { apiDocument } from "../../src/bootstrap/openapi.js";
import { createDatabase } from "../../src/infra/database/database.js";
import { ephemeralKeys } from "../fixtures/ephemeral_keys.mjs";
import { prismaMigration } from "../fixtures/migrate.js";
import {
  calibrationEntry,
  meterEntry,
  sgvEntry,
} from "../fixtures/xdrip_entries.js";

const upload = "/api/v1/glucose/xdrip/v1/entries";
const sources = "/api/v1/glucose/sources";
const readings = "/api/v1/glucose/readings";
const password = "senha sintética longa";
const env = {
  ...ephemeralKeys().env,
  EYVO_AUTH_LOGIN_IP_LIMIT: "1000",
  EYVO_AUTH_LOGIN_ACCOUNT_LIMIT: "1000",
  EYVO_AUTH_REGISTER_IP_LIMIT: "1000",
  EYVO_XDRIP_REQUEST_LIMIT: "1000",
  EYVO_XDRIP_FAILURE_LIMIT: "1000",
};
const T0 = Date.parse("2026-12-22T11:00:00.000Z");
const FIVE_MINUTES = 5 * 60_000;

type Api = ReturnType<typeof request>;
type Person = { userId: string; token: string };
type Device = Person & { sourceId: string; secret: string; header: string };

let container: StartedPostgreSqlContainer | undefined;
let db: ReturnType<typeof createDatabase>;
let otherDb: ReturnType<typeof createDatabase>;
let api: Api;
let otherApi: Api;
let logs: string[];

async function client(
  database: ReturnType<typeof createDatabase>,
  overrides: NodeJS.ProcessEnv = {},
) {
  const logger = pino(
    { base: null },
    { write: (line: string) => void logs.push(line) },
  );
  const mount = await composeApi(
    database,
    { ...env, ...overrides },
    () => new Date(Date.parse("2026-12-22T12:00:00.000Z")),
    (report) => logger.info(report, "ingest"),
  );
  return request(
    createApp(database.probe, logger, true, { mount, document: apiDocument }),
  );
}

beforeAll(async () => {
  container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const url = container.getConnectionUri();
  prismaMigration(url, "migrate", "deploy");
  prismaMigration(
    url,
    "migrate",
    "diff",
    "--from-config-datasource",
    "--to-schema",
    "prisma/schema.prisma",
    "--exit-code",
  );
  db = createDatabase(url);
  otherDb = createDatabase(url);
});

afterAll(async () => {
  try {
    await Promise.all([db?.close(), otherDb?.close()]);
  } finally {
    await container?.stop();
  }
});

beforeEach(async () => {
  logs = [];
  [api, otherApi] = await Promise.all([client(db), client(otherDb)]);
});

const bearer = (person: Person) => `Bearer ${person.token}`;
const headerOf = (secret: string) =>
  createHash("sha1").update(secret).digest("hex");

async function account(): Promise<Person> {
  const email = `${randomUUID()}@example.invalid`;
  await api.post("/api/v1/auth/register").send({ email, password }).expect(200);
  const login = await api
    .post("/api/v1/auth/login")
    .send({ email, password })
    .expect(200);
  const token = String(login.body.data.accessToken);
  const me = await api
    .get("/api/v1/users/me")
    .set("Authorization", `Bearer ${token}`)
    .expect(200);
  return { userId: String(me.body.data.id), token };
}

async function device(owner?: Person): Promise<Device> {
  const person = owner ?? (await account());
  const created = await api
    .post(sources)
    .set("Authorization", bearer(person))
    .expect(201);
  const secret = String(created.body.data.secret);
  return {
    ...person,
    sourceId: String(created.body.data.id),
    secret,
    header: headerOf(secret),
  };
}

const send = (from: Device, entries: unknown, through: Api = api) =>
  through
    .post(upload)
    .set("api-secret", from.header)
    .set("Content-Type", "application/json; charset=utf-8")
    .send(JSON.stringify(entries));

const history = async (person: Person) =>
  (
    await api
      .get(`${readings}?limit=100`)
      .set("Authorization", bearer(person))
      .expect(200)
  ).body.data as {
    id: string;
    externalId: string;
    source: string;
    value: string;
    trend: string | null;
    measuredAt: string;
  }[];

const counts = (over: object) => ({
  received: 1,
  stored: 0,
  duplicate: 0,
  conflict: 0,
  ignored: 0,
  sensorError: 0,
  specialStored: 0,
  specialDuplicate: 0,
  rejected: 0,
  ...over,
});

const batch = (size: number, start = T0) =>
  Array.from({ length: size }, (_, index) =>
    sgvEntry(start + index * FIVE_MINUTES, 100 + index),
  );

const stored = (ownerId: string) =>
  db.client.glucoseReading.count({ where: { ownerId } });

/** Readings, revisions and events must always describe the same facts. */
async function expectConsistent(ownerId: string) {
  const rows = await db.client.glucoseReading.findMany({
    where: { ownerId },
    orderBy: { revision: "asc" },
    select: { id: true, revision: true },
  });
  const stream = await db.client.glucoseStream.findUnique({
    where: { ownerId },
  });
  expect(rows.map((row) => row.revision)).toEqual(
    rows.map((_, index) => BigInt(index + 1)),
  );
  expect(stream?.revision ?? 0n).toBe(BigInt(rows.length));
  const events = await db.client.glucoseOutboxEvent.findMany({
    where: { ownerId },
    orderBy: { streamVersion: "asc" },
    include: { deliveries: true },
  });
  expect(events.map((event) => [event.readingId, event.streamVersion])).toEqual(
    rows.map((row) => [row.id, row.revision]),
  );
  expect(events.every((event) => event.deliveries.length === 1)).toBe(true);
}

test("F3-T01/T02/T08: stores a batch with the original instant and its events", async () => {
  const phone = await device();
  const reply = await send(phone, batch(3)).expect(200);
  expect(reply.body.data).toEqual(counts({ received: 3, stored: 3 }));
  const list = await history(phone);
  expect(list.map((item) => item.value)).toEqual(["102", "101", "100"]);
  expect(list[2]).toMatchObject({
    externalId: `sgv:${T0}`,
    source: "xdrip",
    trend: "Flat",
    measuredAt: new Date(T0).toISOString(),
  });
  const row = await db.client.glucoseReading.findFirstOrThrow({
    where: { ownerId: phone.userId, externalId: `sgv:${T0}` },
  });
  expect(row.unit).toBe("mg/dL");
  expect(row.receivedAt.toISOString()).toBe("2026-12-22T12:00:00.000Z");
  expect(row.actorId).toBeNull();
  await expectConsistent(phone.userId);
});

test("F3-T03/T05: refuses every other credential with the same answer", async () => {
  const phone = await device();
  const attempts = [
    "",
    "not-a-digest",
    headerOf("another secret"),
    phone.secret,
    headerOf(phone.header),
    phone.token,
  ];
  const problems = [];
  for (const header of attempts) {
    const reply = await api
      .post(upload)
      .set("api-secret", header)
      .send(batch(1))
      .expect(401);
    expect(reply.body.requestId).toEqual(expect.any(String));
    problems.push({ ...reply.body, requestId: null });
  }
  await api
    .post(upload)
    .set("Authorization", bearer(phone))
    .send(batch(1))
    .expect(401);
  expect(new Set(problems.map((problem) => JSON.stringify(problem))).size).toBe(
    1,
  );
  // The integration secret opens nothing else.
  await api
    .get(readings)
    .set("Authorization", `Bearer ${phone.header}`)
    .expect(401);
  expect(await stored(phone.userId)).toBe(0);

  const stranger = await device();
  await send(stranger, batch(2)).expect(200);
  // The payload cannot choose the owner.
  await send(phone, [
    { ...sgvEntry(T0), ownerId: stranger.userId, sourceId: stranger.sourceId },
  ]).expect(200);
  expect(await stored(phone.userId)).toBe(1);
  expect(await stored(stranger.userId)).toBe(2);
});

test("F3-T04/T05/T38: revocation and rotation keep the source identity", async () => {
  const phone = await device();
  await send(phone, batch(2)).expect(200);
  const stranger = await account();
  const path = `${sources}/${phone.sourceId}/credential`;
  await api.delete(path).set("Authorization", bearer(stranger)).expect(404);
  await api.post(path).set("Authorization", bearer(stranger)).expect(404);
  expect(
    (await api.get(sources).set("Authorization", bearer(stranger)).expect(200))
      .body.data,
  ).toEqual([]);

  await api.delete(path).set("Authorization", bearer(phone)).expect(204);
  await api.delete(path).set("Authorization", bearer(phone)).expect(204);
  await send(phone, batch(3)).expect(401);

  const rotated = await api
    .post(path)
    .set("Authorization", bearer(phone))
    .expect(201);
  const renewed = {
    ...phone,
    header: headerOf(String(rotated.body.data.secret)),
  };
  const reply = await send(renewed, batch(3)).expect(200);
  expect(reply.body.data).toEqual(
    counts({ received: 3, stored: 1, duplicate: 2 }),
  );
  await send(phone, batch(1)).expect(401);
  const listed = await api
    .get(sources)
    .set("Authorization", bearer(phone))
    .expect(200);
  expect(listed.body.data).toHaveLength(1);
  expect(JSON.stringify(listed.body)).not.toMatch(/secret|hash/i);
  const events = await db.client.securityEvent.findMany({
    where: { actorId: phone.userId, eventType: { startsWith: "glucose_" } },
  });
  expect(events.map((event) => event.eventType).sort()).toEqual([
    "glucose_credential.issued",
    "glucose_credential.issued",
    "glucose_credential.revoked",
    "glucose_source.created",
  ]);
});

test("revocation concurrent with uploads leaves no write after it", async () => {
  const phone = await device();
  const revoke = api
    .delete(`${sources}/${phone.sourceId}/credential`)
    .set("Authorization", bearer(phone))
    .then((reply) => reply.status);
  const uploads = Array.from({ length: 6 }, (_, index) =>
    send(phone, batch(5, T0 + index * 60 * FIVE_MINUTES), otherApi).then(
      (reply) => reply.status,
    ),
  );
  expect(await revoke).toBe(204);
  const statuses = await Promise.all(uploads);
  expect(statuses.every((status) => status === 200 || status === 401)).toBe(
    true,
  );
  expect(await stored(phone.userId)).toBe(
    statuses.filter((status) => status === 200).length * 5,
  );
  await send(phone, batch(1, T0 - FIVE_MINUTES)).expect(401);
  await expectConsistent(phone.userId);
});

test("F3.2: a revocation that waits too long for the lock is retryable, not an internal error", async () => {
  const phone = await device();
  const revoke = () =>
    api
      .delete(`${sources}/${phone.sourceId}/credential`)
      .set("Authorization", bearer(phone));
  await send(phone, [sgvEntry(T0)]).expect(200);
  let locked = () => {};
  let release = () => {};
  const isLocked = new Promise<void>((resolve) => (locked = resolve));
  const holder = otherDb.client.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM glucose_streams WHERE owner_id = ${phone.userId}::uuid FOR UPDATE`;
    locked();
    await new Promise<void>((resolve) => (release = resolve));
  });
  await isLocked;
  try {
    const refused = await revoke();
    expect(refused.status).toBe(503);
    expect(refused.body.code).toBe("DEPENDENCY_UNAVAILABLE");
  } finally {
    release();
    await holder;
  }
  await revoke().expect(204);
  await send(phone, [sgvEntry(T0 + 1000)]).expect(401);
});

test("F3.2: a clock behind the credential creation does not block its revocation", async () => {
  const phone = await device();
  await db.client.$executeRaw`
    UPDATE glucose_source_credentials
    SET created_at = created_at + interval '5 seconds'
    WHERE source_id = ${phone.sourceId}::uuid
  `;
  await api
    .delete(`${sources}/${phone.sourceId}/credential`)
    .set("Authorization", bearer(phone))
    .expect(204);
  await send(phone, [sgvEntry(T0)]).expect(401);
});

test("limits active sources per owner", async () => {
  const person = await account();
  for (let index = 0; index < 5; index++) await device(person);
  const refused = await api
    .post(sources)
    .set("Authorization", bearer(person))
    .expect(409);
  expect(refused.body.code).toBe("SOURCE_LIMIT_REACHED");
});

test("disabled owners cannot upload", async () => {
  const phone = await device();
  await db.client.user.update({
    where: { id: phone.userId },
    data: { status: "disabled" },
  });
  await send(phone, batch(1)).expect(401);
});

test("F3-T09/T10/T42: late and unordered entries enter by measurement time", async () => {
  const phone = await device();
  const [first, second, third] = batch(3);
  await send(phone, [third]).expect(200);
  await send(phone, [second, first]).expect(200);
  expect((await history(phone)).map((item) => item.externalId)).toEqual(
    [third, second, first].map((entry) => `sgv:${entry?.date}`),
  );
  await expectConsistent(phone.userId);
});

test("F3-T11/T12/T13/T21/T39: resends are duplicates and create no new event", async () => {
  const phone = await device();
  await send(phone, batch(4)).expect(200);
  // The client lost the answer and repeats the whole batch.
  const again = await send(phone, batch(4)).expect(200);
  expect(again.body.data).toEqual(counts({ received: 4, duplicate: 4 }));
  const overlap = await send(phone, batch(6).slice(2)).expect(200);
  expect(overlap.body.data).toEqual(
    counts({ received: 4, stored: 2, duplicate: 2 }),
  );
  const twice = sgvEntry(T0 - FIVE_MINUTES);
  const within = await send(phone, [twice, twice]).expect(200);
  expect(within.body.data).toEqual(
    counts({ received: 2, stored: 1, duplicate: 1 }),
  );
  expect(await stored(phone.userId)).toBe(7);
  await expectConsistent(phone.userId);
});

test("F3-T14/T42: concurrent resends and overlaps store each entry once", async () => {
  const phone = await device();
  const all = batch(40);
  const replies = await Promise.all(
    Array.from({ length: 8 }, (_, index) =>
      send(phone, all.slice(index % 4), index % 2 ? otherApi : api),
    ),
  );
  expect(replies.map((reply) => reply.status)).toEqual(Array(8).fill(200));
  expect(replies.reduce((sum, reply) => sum + reply.body.data.stored, 0)).toBe(
    40,
  );
  expect(await stored(phone.userId)).toBe(40);
  await expectConsistent(phone.userId);
});

test("F3-T15: divergent content never overwrites and is kept once for review", async () => {
  const phone = await device();
  await send(phone, [sgvEntry(T0, 120, "Flat")]).expect(200);
  for (let attempt = 0; attempt < 2; attempt++) {
    const reply = await send(phone, [sgvEntry(T0, 135, "SingleUp")]).expect(
      200,
    );
    expect(reply.body.data).toEqual(counts({ conflict: 1 }));
  }
  // Only the trend differs: the slope is recomputed by the app.
  const trendOnly = await send(phone, [sgvEntry(T0, 120, "SingleUp")]).expect(
    200,
  );
  expect(trendOnly.body.data).toEqual(counts({ duplicate: 1 }));
  expect(await history(phone)).toMatchObject([{ value: "120", trend: "Flat" }]);
  const conflicts = await db.client.glucoseIngestConflict.findMany({
    where: { ownerId: phone.userId },
  });
  expect(conflicts.map((row) => row.value.toFixed())).toEqual(["135"]);
  await expectConsistent(phone.userId);
});

test("F3-T16/T17: identity is scoped to the source", async () => {
  const phone = await device();
  const tablet = await device(phone);
  const stranger = await device();
  for (const origin of [phone, tablet, stranger]) {
    const reply = await send(origin, batch(2)).expect(200);
    expect(reply.body.data.stored).toBe(2);
  }
  expect(await stored(phone.userId)).toBe(4);
  expect(await stored(stranger.userId)).toBe(2);
});

test("F3-T19/T20: a failure in the outbox rolls the whole batch back", async () => {
  const phone = await device();
  await db.client.$executeRawUnsafe(`
    CREATE FUNCTION fail_delivery() RETURNS trigger AS $$
    BEGIN RAISE EXCEPTION 'synthetic failure'; END $$ LANGUAGE plpgsql
  `);
  await db.client.$executeRawUnsafe(`
    CREATE TRIGGER fail_delivery BEFORE INSERT ON glucose_outbox_deliveries
    FOR EACH ROW EXECUTE FUNCTION fail_delivery()
  `);
  try {
    const reply = await send(phone, batch(3)).expect(500);
    expect(JSON.stringify(reply.body)).not.toMatch(/synthetic|delivery/);
    // The cause is identifiable by its code, without its text.
    const failure = logs.find((line) => line.includes('"request failed"'));
    expect(JSON.parse(failure ?? "{}")).toMatchObject({
      requestId: reply.body.requestId,
      sqlState: "P0001",
    });
    expect(logs.join("")).not.toMatch(/synthetic/);
    expect(await stored(phone.userId)).toBe(0);
    expect(
      await db.client.glucoseOutboxEvent.count({
        where: { ownerId: phone.userId },
      }),
    ).toBe(0);
  } finally {
    await db.client.$executeRawUnsafe(
      "DROP TRIGGER fail_delivery ON glucose_outbox_deliveries",
    );
    await db.client.$executeRawUnsafe("DROP FUNCTION fail_delivery");
  }
  await send(phone, batch(3)).expect(200);
  await expectConsistent(phone.userId);
});

test("F3-T06/T44: a bad entry does not block the valid ones", async () => {
  const phone = await device();
  const reply = await send(phone, [
    sgvEntry(T0),
    meterEntry(T0),
    calibrationEntry(T0),
    sgvEntry(T0 + 1, 38),
    { type: "sgv", date: T0 + 2 },
  ]).expect(200);
  expect(reply.body.data).toEqual(
    counts({
      received: 5,
      stored: 1,
      ignored: 2,
      sensorError: 1,
      specialStored: 1,
      rejected: 1,
    }),
  );
  const nothing = await send(phone, []).expect(200);
  expect(nothing.body.data).toEqual(counts({ received: 0 }));
});

test("F3-T06/T31: refuses malformed, oversized and mistyped bodies", async () => {
  const phone = await device();
  const post = () =>
    api
      .post(upload)
      .set("api-secret", phone.header)
      .set("Content-Type", "application/json");
  await post().send("[{").expect(400);
  await post().send('{"type":"sgv"}').expect(422);
  await post()
    .send(JSON.stringify(Array(1501).fill(1)))
    .expect(422);
  await post()
    .send(JSON.stringify([{ padding: "x".repeat(1_100_000) }]))
    .expect(413);
  await api
    .post(upload)
    .set("api-secret", phone.header)
    .set("Content-Type", "text/plain")
    .send("[]")
    .expect(415);
  expect(await stored(phone.userId)).toBe(0);
});

test("accepts a gzipped body and limits its inflated size", async () => {
  const phone = await device();
  const gzipped = (body: unknown) =>
    api
      .post(upload)
      .set("api-secret", phone.header)
      .set("Content-Type", "application/json")
      .set("Content-Encoding", "gzip")
      .serialize((value) => value as never)
      .send(gzipSync(JSON.stringify(body)) as never);
  const reply = await gzipped(batch(2)).expect(200);
  expect(reply.body.data.stored).toBe(2);
  await gzipped([{ padding: "x".repeat(1_100_000) }]).expect(413);
  await api
    .post(upload)
    .set("api-secret", phone.header)
    .set("Content-Type", "application/json")
    .set("Content-Encoding", "gzip")
    .send("[]")
    .expect(400);
});

test("accepts the largest queue xDrip can send at once", async () => {
  const phone = await device();
  const reply = await send(phone, batch(1500)).expect(200);
  expect(reply.body.data.stored).toBe(1500);
  const again = await send(phone, batch(1500)).expect(200);
  expect(again.body.data.duplicate).toBe(1500);
  await expectConsistent(phone.userId);
});

test("F3-T31: limits requests per source and failures per address", async () => {
  const phone = await device();
  const limited = await client(db, {
    EYVO_XDRIP_REQUEST_LIMIT: "2",
    EYVO_XDRIP_FAILURE_LIMIT: "3",
  });
  await send(phone, [], limited).expect(200);
  await send(phone, [], limited).expect(200);
  const throttled = await send(phone, [], limited).expect(429);
  expect(Number(throttled.headers["retry-after"])).toBeGreaterThan(0);
  for (let attempt = 0; attempt < 3; attempt++) {
    await limited.post(upload).set("api-secret", headerOf("x")).expect(401);
  }
  await limited.post(upload).set("api-secret", headerOf("x")).expect(429);
  // The same address still serves a valid credential.
  await send(await device(), [], limited).expect(200);
});

test("revokes and limits sources older than the listed page", async () => {
  const owner = await device();
  await db.client.glucoseSource.createMany({
    data: Array.from({ length: 100 }, () => ({
      ownerId: owner.userId,
      kind: "xdrip",
      sourceKey: randomUUID(),
      createdAt: new Date(Date.now() + 60_000),
    })),
  });
  const listed = await api
    .get(sources)
    .set("Authorization", bearer(owner))
    .expect(200);
  expect(listed.body.data.map((item: { id: string }) => item.id)).toContain(
    owner.sourceId,
  );
  for (let extra = 0; extra < 4; extra++) await device(owner);
  await api.post(sources).set("Authorization", bearer(owner)).expect(409);
  await api
    .delete(`${sources}/${owner.sourceId}/credential`)
    .set("Authorization", bearer(owner))
    .expect(204);
  await send(owner, []).expect(401);
});

test("F3-T41/T43: manual and xDrip readings share one exact history", async () => {
  const phone = await device();
  await send(phone, batch(2)).expect(200);
  await api
    .post(readings)
    .set("Authorization", bearer(phone))
    .set("Idempotency-Key", randomUUID())
    .send({
      externalId: randomUUID(),
      measuredAt: new Date(T0 + 60_000).toISOString(),
      value: "99999999.9999",
      unit: "mg/dL",
    })
    .expect(201);
  const list = await history(phone);
  expect(list.map((item) => [item.source, item.value])).toEqual([
    ["xdrip", "101"],
    ["manual", "99999999.9999"],
    ["xdrip", "100"],
  ]);
  const paged = [];
  let cursor: string | null = null;
  do {
    const page: request.Response = await api
      .get(`${readings}?limit=1${cursor ? `&cursor=${cursor}` : ""}`)
      .set("Authorization", bearer(phone))
      .expect(200);
    paged.push(...page.body.data);
    cursor = page.body.meta.pagination.nextCursor;
  } while (cursor);
  expect(paged).toEqual(list);
  await expectConsistent(phone.userId);
});

test("F3-T32/T45: logs carry counts, never secrets or values", async () => {
  const phone = await device();
  await send(phone, [sgvEntry(T0, 287)]).expect(200);
  await send(phone, [sgvEntry(T0, 288)]).expect(200);
  await api.post(upload).set("api-secret", headerOf("x")).expect(401);
  const output = logs.join("");
  expect(output).toContain('"msg":"ingest"');
  for (const secret of [
    phone.secret,
    phone.header,
    phone.token,
    phone.userId,
    phone.sourceId,
    "287",
    "288",
    `sgv:${T0}`,
  ]) {
    // Timestamps and ids may contain digits, so match whole JSON values.
    const pattern = /^\d+$/.test(secret)
      ? new RegExp(`[:"]${secret}[,"}]`)
      : secret;
    expect(output).not.toMatch(pattern);
  }
});

test("F3-T33: the OpenAPI contract is valid and matches the responses", async () => {
  const document = (await api.get("/openapi.json").expect(200)).body;
  await SwaggerParser.validate(structuredClone(document));
  const schema = (path: string, method: string, status: number) =>
    document.paths[path][method].responses[status].content["application/json"]
      .schema.properties.data;
  const phone = await device();
  const reply = await send(phone, batch(1)).expect(200);
  expect(Object.keys(reply.body.data).sort()).toEqual(
    [...schema(upload, "post", 200).required].sort(),
  );
  const [item] = await history(phone);
  expect(Object.keys(item ?? {}).sort()).toEqual(
    [...schema(readings, "get", 200).items.required].sort(),
  );
  const listed = await api
    .get(sources)
    .set("Authorization", bearer(phone))
    .expect(200);
  expect(Object.keys(listed.body.data[0]).sort()).toEqual(
    [...schema(sources, "get", 200).items.required].sort(),
  );
});

const statesOf = (ownerId: string) =>
  db.client.glucoseSensorState.findMany({
    where: { ownerId },
    orderBy: [{ measuredAt: "asc" }, { code: "asc" }],
  });

test("F3.1-T01..T05/T07/T08/T10: special codes are kept apart from readings", async () => {
  const phone = await device();
  const mixed = [
    sgvEntry(T0, 120),
    sgvEntry(T0, 38),
    sgvEntry(T0 + 1, 12),
    sgvEntry(T0 + 2, 39),
  ];
  const first = await send(phone, mixed).expect(200);
  expect(first.body.data).toEqual(
    counts({ received: 4, stored: 2, sensorError: 2, specialStored: 2 }),
  );
  const again = await send(phone, mixed).expect(200);
  expect(again.body.data).toEqual(
    counts({
      received: 4,
      duplicate: 2,
      sensorError: 2,
      specialDuplicate: 2,
    }),
  );
  // Another code at the same instant is another occurrence, not an overwrite.
  await send(phone, [sgvEntry(T0, 5)]).expect(200);
  expect(await statesOf(phone.userId)).toMatchObject([
    {
      code: 5,
      classification: "undetermined",
      sourceId: phone.sourceId,
      measuredAt: new Date(T0),
    },
    {
      code: 38,
      classification: "ambiguous",
      externalId: `sgv:${T0}`,
      device: "xDrip-DexcomG6",
    },
    { code: 12, measuredAt: new Date(T0 + 1) },
  ]);
  expect((await history(phone)).map((item) => item.value)).toEqual([
    "39",
    "120",
  ]);
  // Only the two readings have revisions and events.
  await expectConsistent(phone.userId);
});

test("F3.1-T06: occurrences stay with their owner and source", async () => {
  const phone = await device();
  const tablet = await device(phone);
  const stranger = await device();
  for (const origin of [phone, tablet, stranger]) {
    const reply = await send(origin, [sgvEntry(T0, 38)]).expect(200);
    expect(reply.body.data.specialStored).toBe(1);
  }
  expect(
    (await statesOf(phone.userId)).map((row) => row.sourceId).sort(),
  ).toEqual([phone.sourceId, tablet.sourceId].sort());
  expect(await statesOf(stranger.userId)).toHaveLength(1);
});

test("F3.1-T09: a failure storing a state rejects the whole batch", async () => {
  const phone = await device();
  await db.client.$executeRawUnsafe(`
    CREATE FUNCTION fail_state() RETURNS trigger AS $$
    BEGIN RAISE EXCEPTION 'synthetic failure'; END $$ LANGUAGE plpgsql
  `);
  await db.client.$executeRawUnsafe(`
    CREATE TRIGGER fail_state BEFORE INSERT ON glucose_sensor_states
    FOR EACH ROW EXECUTE FUNCTION fail_state()
  `);
  const mixed = [sgvEntry(T0, 120), sgvEntry(T0 + 1, 38)];
  try {
    await send(phone, mixed).expect(500);
    expect(await stored(phone.userId)).toBe(0);
    expect(await statesOf(phone.userId)).toEqual([]);
  } finally {
    await db.client.$executeRawUnsafe(
      "DROP TRIGGER fail_state ON glucose_sensor_states",
    );
    await db.client.$executeRawUnsafe("DROP FUNCTION fail_state");
  }
  await send(phone, mixed).expect(200);
  await expectConsistent(phone.userId);
});

const auditOf = (actorId: string) =>
  db.client.securityEvent.findMany({
    where: { actorId, eventType: { startsWith: "glucose_" } },
    orderBy: [{ createdAt: "asc" }, { eventType: "asc" }],
  });

test("F3.1-T33..T37: the audit names the source and credential affected", async () => {
  const owner = await account();
  const phone = await device(owner);
  const tablet = await device(owner);
  const credentialsOf = async (sourceId: string) =>
    (
      await db.client.glucoseSourceCredential.findMany({
        where: { sourceId },
        orderBy: [{ revokedAt: "asc" }],
      })
    ).map((row) => row.id);
  const [original = ""] = await credentialsOf(phone.sourceId);
  const rotated = await api
    .post(`${sources}/${phone.sourceId}/credential`)
    .set("Authorization", bearer(owner))
    .expect(201);
  await api
    .delete(`${sources}/${phone.sourceId}/credential`)
    .set("Authorization", bearer(owner))
    .expect(204);
  const [, replacement = ""] = await credentialsOf(phone.sourceId);
  const [other = ""] = await credentialsOf(tablet.sourceId);
  const audit = await auditOf(owner.userId);
  const trail = audit.map((row) =>
    [row.eventType, row.resourceId, row.credentialId].join(" "),
  );
  expect(trail.sort()).toEqual(
    [
      `glucose_source.created ${phone.sourceId} `,
      `glucose_credential.issued ${phone.sourceId} ${original}`,
      `glucose_source.created ${tablet.sourceId} `,
      `glucose_credential.issued ${tablet.sourceId} ${other}`,
      `glucose_credential.revoked ${phone.sourceId} ${original}`,
      `glucose_credential.issued ${phone.sourceId} ${replacement}`,
      `glucose_credential.revoked ${phone.sourceId} ${replacement}`,
    ].sort(),
  );
  expect(audit.every((row) => row.sessionId && row.requestId)).toBe(true);

  const secret = String(rotated.body.data.secret);
  const text = JSON.stringify(audit);
  for (const material of [
    phone.secret,
    phone.header,
    secret,
    headerOf(secret),
  ]) {
    expect(text).not.toContain(material);
    expect(text).not.toContain(
      createHash("sha256").update(material).digest("hex"),
    );
  }

  // Another person cannot act on the source, and leaves no success behind.
  const intruder = await account();
  await api
    .post(`${sources}/${tablet.sourceId}/credential`)
    .set("Authorization", bearer(intruder))
    .expect(404);
  await api
    .delete(`${sources}/${tablet.sourceId}/credential`)
    .set("Authorization", bearer(intruder))
    .expect(404);
  expect(await auditOf(intruder.userId)).toEqual([]);
});

test("F3.1-T38: without its audit record the credential change does not happen", async () => {
  const owner = await account();
  const phone = await device(owner);
  await db.client.$executeRawUnsafe(`
    CREATE FUNCTION fail_audit() RETURNS trigger AS $$
    BEGIN RAISE EXCEPTION 'synthetic failure'; END $$ LANGUAGE plpgsql
  `);
  await db.client.$executeRawUnsafe(`
    CREATE TRIGGER fail_audit BEFORE INSERT ON security_events
    FOR EACH ROW WHEN (NEW.event_type = 'glucose_credential.issued')
    EXECUTE FUNCTION fail_audit()
  `);
  const before = await auditOf(owner.userId);
  try {
    await api.post(sources).set("Authorization", bearer(owner)).expect(500);
    await api
      .post(`${sources}/${phone.sourceId}/credential`)
      .set("Authorization", bearer(owner))
      .expect(500);
  } finally {
    await db.client.$executeRawUnsafe(
      "DROP TRIGGER fail_audit ON security_events",
    );
    await db.client.$executeRawUnsafe("DROP FUNCTION fail_audit");
  }
  expect(await auditOf(owner.userId)).toEqual(before);
  expect(
    await db.client.glucoseSource.count({ where: { ownerId: owner.userId } }),
  ).toBe(1);
  await send(phone, []).expect(200);
});
