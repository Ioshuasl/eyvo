import { createHash, randomUUID } from "node:crypto";
import SwaggerParser from "@apidevtools/swagger-parser";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import { pino } from "pino";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { DependencyUnavailable } from "../../src/shared/errors/dependency_unavailable.js";
import { createApp } from "../../src/app.js";
import { composeApi } from "../../src/bootstrap/api.js";
import { apiDocument } from "../../src/bootstrap/openapi.js";
import { createDatabase } from "../../src/infra/database/database.js";
import { ephemeralKeys } from "../fixtures/ephemeral_keys.mjs";
import { sgvEntry } from "../fixtures/xdrip_entries.js";
import { prismaMigration } from "../fixtures/migrate.js";

const route = "/api/v1/glucose/readings";
const password = "senha sintética longa";
const env = {
  ...ephemeralKeys().env,
  EYVO_AUTH_LOGIN_IP_LIMIT: "1000",
  EYVO_AUTH_LOGIN_ACCOUNT_LIMIT: "1000",
  EYVO_AUTH_REGISTER_IP_LIMIT: "1000",
};
type Api = ReturnType<typeof request>;
type Person = { userId: string; token: string };

let container: StartedPostgreSqlContainer | undefined;
let db: ReturnType<typeof createDatabase>;
let otherDb: ReturnType<typeof createDatabase>;
let api: Api;
let otherApi: Api;
let time: number;
let logs: string[];

async function client(database: ReturnType<typeof createDatabase>) {
  const mount = await composeApi(database, env, () => new Date(time));
  const logger = pino(
    { base: null },
    { write: (line: string) => void logs.push(line) },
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
  time = Date.parse("2026-12-22T12:00:00.000Z");
  logs = [];
  [api, otherApi] = await Promise.all([client(db), client(otherDb)]);
});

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

function measurement(changes: Record<string, unknown> = {}) {
  return {
    externalId: randomUUID(),
    measuredAt: "2026-12-22T11:30:00.000Z",
    value: "123.4567",
    unit: "mg/dL",
    ...changes,
  };
}

function create(
  person: Person,
  body: object,
  key: string = randomUUID(),
  target: Api = api,
) {
  return target
    .post(route)
    .set("Authorization", `Bearer ${person.token}`)
    .set("Idempotency-Key", key)
    .send(body);
}

function history(person: Person, query: object = {}) {
  return api
    .get(route)
    .set("Authorization", `Bearer ${person.token}`)
    .query(query);
}

function stored(person: Person) {
  return db.client.glucoseReading.count({ where: { ownerId: person.userId } });
}

async function revision(person: Person) {
  const stream = await db.client.glucoseStream.findUnique({
    where: { ownerId: person.userId },
  });
  return stream?.revision;
}

test("registers a reading and returns it in the history", async () => {
  const person = await account();
  const body = measurement({
    value: "5.500",
    unit: "mmol/L",
    notes: " jejum ",
  });
  const created = await create(person, body).expect(201);
  expect(created.body.data).toEqual({
    id: expect.any(String),
    externalId: body.externalId,
    source: "manual",
    trend: null,
    measuredAt: body.measuredAt,
    value: "5.5",
    unit: "mmol/L",
    notes: " jejum ",
    createdAt: "2026-12-22T12:00:00.000Z",
  });
  expect(created.body.meta.requestId).toBe(created.headers["x-request-id"]);
  const listing = await history(person).expect(200);
  expect(listing.body.data).toEqual([created.body.data]);
  expect(listing.body.meta.pagination).toEqual({ nextCursor: null });
  const row = await db.client.glucoseReading.findUniqueOrThrow({
    where: { id: created.body.data.id },
    include: { source: true },
  });
  expect(row).toMatchObject({
    ownerId: person.userId,
    actorId: person.userId,
    revision: 1n,
    receivedAt: new Date(time),
    source: { ownerId: person.userId, kind: "manual" },
  });
  expect(row.value.toFixed()).toBe("5.5");
});

test("requires authentication and leaves nothing behind", async () => {
  const before = await db.client.glucoseReading.count();
  for (const reply of [
    await api.get(route).expect(401),
    await api
      .post(route)
      .set("Idempotency-Key", randomUUID())
      .send(measurement())
      .expect(401),
    await api.get(route).set("Authorization", "Bearer a.b.c").expect(401),
  ]) {
    expect(reply.body.code).toBe("UNAUTHENTICATED");
    expect(reply.headers["www-authenticate"]).toContain("Bearer");
  }
  expect(await db.client.glucoseReading.count()).toBe(before);
});

test("rejects invalid input without persisting or echoing it", async () => {
  const person = await account();
  const marker = "PRIVATE_NOTE_SYNTHETIC";
  const invalid: Record<string, unknown>[] = [
    { externalId: "not-a-uuid" },
    { externalId: undefined },
    { measuredAt: "2026-12-22T11:30:00" },
    { measuredAt: "2026-12-22T08:30:00-03:00" },
    { measuredAt: "2026-12-22T11:30:00.0001Z" },
    { measuredAt: "2026-02-30T11:30:00Z" },
    { measuredAt: "0000-01-01T00:00:00Z" },
    { value: 123 },
    { value: "0" },
    { value: "0.0000" },
    { value: "-1" },
    { value: "1.00001" },
    { value: "100000000" },
    { value: "1e3" },
    { unit: "mg" },
    { unit: undefined },
    { notes: "" },
    { notes: "x".repeat(501) },
    { notes: `${marker}\0` },
    { ownerId: randomUUID() },
  ];
  for (const change of invalid) {
    const reply = await create(person, measurement(change));
    expect(reply.status, JSON.stringify(change)).toBe(422);
    expect(reply.body.code).toBe("VALIDATION_ERROR");
    expect(reply.text).not.toContain(marker);
  }
  const auth = `Bearer ${person.token}`;
  await api
    .post(route)
    .set("Authorization", auth)
    .send(measurement())
    .expect(422);
  await create(person, measurement(), "short").expect(422);
  await create(person, measurement()).query({ userId: "x" }).expect(422);
  const malformed = await api
    .post(route)
    .set("Authorization", auth)
    .set("Idempotency-Key", randomUUID())
    .type("json")
    .send(`{"notes":"${marker}"`)
    .expect(400);
  expect(malformed.text).not.toContain(marker);
  await api
    .post(route)
    .set("Authorization", auth)
    .type("text")
    .send("x")
    .expect(415);
  for (const query of [
    { limit: 0 },
    { limit: 101 },
    { cursor: "x.y" },
    { from: "2026-12-22" },
    { from: "2026-12-22T11:00:00Z", to: "2026-12-22T11:00:00Z" },
    { userId: randomUUID() },
  ]) {
    await history(person, query).expect(422);
  }
  expect(await stored(person)).toBe(0);
});

test("isolates the history of two owners", async () => {
  const first = await account();
  const second = await account();
  const mine = await create(first, measurement({ value: "101" })).expect(201);
  const theirs = await create(second, measurement({ value: "202" })).expect(
    201,
  );
  expect((await history(first).expect(200)).body.data).toEqual([
    mine.body.data,
  ]);
  expect((await history(second).expect(200)).body.data).toEqual([
    theirs.body.data,
  ]);
});

test("replays sequential and concurrent resends as a single record", async () => {
  const person = await account();
  const body = measurement({ value: "110" });
  const key = randomUUID();
  const original = await create(person, body, key).expect(201);
  const again = await create(person, body, key).expect(201);
  // Equivalent spelling of the same content is the same operation.
  const respelled = await create(
    person,
    {
      ...body,
      externalId: body.externalId.toUpperCase(),
      measuredAt: "2026-12-22T11:30:00Z",
      value: "110.0",
      notes: null,
    },
    key,
  ).expect(201);
  expect(again.body.data).toEqual(original.body.data);
  expect(respelled.body.data).toEqual(original.body.data);
  expect(await stored(person)).toBe(1);

  const concurrent = await account();
  const shared = measurement();
  const sharedKey = randomUUID();
  const replies = await Promise.all(
    Array.from({ length: 8 }, (_, index) =>
      create(concurrent, shared, sharedKey, index % 2 ? otherApi : api),
    ),
  );
  expect(replies.map((reply) => reply.status)).toEqual(Array(8).fill(201));
  expect(new Set(replies.map((reply) => reply.body.data.id)).size).toBe(1);
  expect(await stored(concurrent)).toBe(1);
  expect(await revision(concurrent)).toBe(1n);
  expect(
    await db.client.glucoseIdempotencyKey.count({
      where: { ownerId: concurrent.userId },
    }),
  ).toBe(1);
});

test("refuses a reused key with other content, also under concurrency", async () => {
  const person = await account();
  const other = await account();
  const body = measurement();
  const key = randomUUID();
  const original = await create(person, body, key).expect(201);
  const conflict = await create(person, { ...body, value: "124" }, key).expect(
    409,
  );
  expect(conflict.body.code).toBe("IDEMPOTENCY_KEY_REUSED");

  // The key and the external identifier are scoped by owner.
  const foreign = await create(other, { ...body, value: "124" }, key).expect(
    201,
  );
  expect(foreign.body.data.id).not.toBe(original.body.data.id);
  expect(await stored(person)).toBe(1);
  expect(await stored(other)).toBe(1);

  const race = randomUUID();
  const replies = await Promise.all([
    create(person, measurement({ value: "1" }), race),
    create(person, measurement({ value: "2" }), race, otherApi),
  ]);
  expect(replies.map((reply) => reply.status).sort()).toEqual([201, 409]);
  expect(await stored(person)).toBe(2);
  expect(await revision(person)).toBe(2n);
});

test("keeps the external identifier unique after the key retention ends", async () => {
  const person = await account();
  const body = measurement();
  const key = randomUUID();
  const original = await create(person, body, key).expect(201);
  const otherKey = await create(person, body).expect(201);
  expect(otherKey.body.data).toEqual(original.body.data);
  const divergent = await create(person, { ...body, unit: "mmol/L" }).expect(
    409,
  );
  expect(divergent.body.code).toBe("EXTERNAL_ID_CONFLICT");

  time += 24 * 60 * 60 * 1000;
  // Access tokens expired together with the retention window.
  const owner = await db.client.user.findUniqueOrThrow({
    where: { id: person.userId },
  });
  const renewed = await api
    .post("/api/v1/auth/login")
    .send({ email: owner.emailNormalized, password })
    .expect(200);
  person.token = renewed.body.data.accessToken;
  const late = await create(person, body, key).expect(201);
  expect(late.body.data).toEqual(original.body.data);
  expect(await stored(person)).toBe(1);
  // The expired key was renewed for the same content and can be checked again.
  await create(person, measurement(), key).expect(409);
});

test("distinct operations may register equal value and time, concurrently", async () => {
  const person = await account();
  const replies = await Promise.all(
    Array.from({ length: 6 }, (_, index) =>
      create(person, measurement(), randomUUID(), index % 2 ? otherApi : api),
    ),
  );
  expect(replies.map((reply) => reply.status)).toEqual(Array(6).fill(201));
  expect(new Set(replies.map((reply) => reply.body.data.id)).size).toBe(6);
  expect(await stored(person)).toBe(6);
  expect(await revision(person)).toBe(6n);
});

test("pages equal timestamps without repeats or gaps, within the interval", async () => {
  const person = await account();
  const stranger = await account();
  const instants = [
    "2026-12-22T09:00:00.000Z",
    "2026-12-22T10:00:00.000Z",
    "2026-12-22T10:00:00.000Z",
    "2026-12-22T10:00:00.000Z",
    "2026-12-22T10:00:00.000Z",
    "2026-12-22T10:00:00.000Z",
    "2026-12-22T11:00:00.000Z",
  ];
  const created = [];
  for (const measuredAt of instants) {
    const reply = await create(person, measurement({ measuredAt })).expect(201);
    created.push(reply.body.data);
  }
  const expected = [...created]
    .sort(
      (a, b) =>
        b.measuredAt.localeCompare(a.measuredAt) || b.id.localeCompare(a.id),
    )
    .map((item) => item.id);

  async function walk(query: Record<string, unknown>) {
    const ids: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await history(person, {
        ...query,
        ...(cursor && { cursor }),
      }).expect(200);
      ids.push(...page.body.data.map((item: { id: string }) => item.id));
      cursor = page.body.meta.pagination.nextCursor ?? undefined;
    } while (cursor && ids.length <= instants.length);
    return ids;
  }

  for (const limit of [1, 2, 3, 100]) {
    expect(await walk({ limit })).toEqual(expected);
  }
  const interval = {
    from: "2026-12-22T10:00:00Z",
    to: "2026-12-22T11:00:00Z",
  };
  expect(await walk({ limit: 2, ...interval })).toEqual(expected.slice(1, 6));

  const first = await history(person, { limit: 2 }).expect(200);
  const cursor = String(first.body.meta.pagination.nextCursor);
  await history(stranger, { limit: 2, cursor }).expect(422);
  await history(person, { limit: 3, cursor }).expect(422);
  await history(person, { limit: 2, cursor, ...interval }).expect(422);
  const tampered = `${cursor.startsWith("A") ? "B" : "A"}${cursor.slice(1)}`;
  await history(person, { limit: 2, cursor: tampered }).expect(422);

  // The cursor outlives the access token, so a new login is needed to check it.
  time += 15 * 60 * 1000;
  const owner = await db.client.user.findUniqueOrThrow({
    where: { id: person.userId },
  });
  const renewed = await api
    .post("/api/v1/auth/login")
    .send({ email: owner.emailNormalized, password })
    .expect(200);
  person.token = renewed.body.data.accessToken;
  await history(person, { limit: 2 }).expect(200);
  await history(person, { limit: 2, cursor }).expect(422);
});

test("a failed write rolls back revision and key; logs carry no values", async () => {
  const person = await account();
  const body = measurement({ value: "987.6543", notes: "PRIVATE_NOTE" });
  const key = randomUUID();
  await db.client
    .$executeRaw`ALTER TABLE glucose_idempotency_keys ADD CONSTRAINT test_reject_key CHECK (false) NOT VALID`;
  try {
    const failed = await create(person, body, key).expect(500);
    expect(failed.body.code).toBe("INTERNAL_ERROR");
    expect(failed.text).not.toContain("test_reject_key");
    expect(await stored(person)).toBe(0);
    expect(await revision(person)).toBeUndefined();
  } finally {
    await db.client
      .$executeRaw`ALTER TABLE glucose_idempotency_keys DROP CONSTRAINT test_reject_key`;
  }
  await create(person, body, key).expect(201);
  await history(person).expect(200);
  expect(await revision(person)).toBe(1n);
  for (const secret of [body.value, "PRIVATE_NOTE", key, person.token]) {
    expect(logs.join("")).not.toContain(secret);
  }
});

test("the database refuses a reading attached to another owner's source", async () => {
  const first = await account();
  const second = await account();
  await create(first, measurement()).expect(201);
  const source = await db.client.glucoseSource.findFirstOrThrow({
    where: { ownerId: first.userId },
  });
  await expect(
    db.client.glucoseReading.create({
      data: {
        ownerId: second.userId,
        sourceId: source.id,
        externalId: randomUUID(),
        measuredAt: new Date(time),
        receivedAt: new Date(time),
        value: "1",
        unit: "mg/dL",
        revision: 1n,
      },
    }),
  ).rejects.toMatchObject({ code: "P2003" });
});

test("the OpenAPI document describes the implemented routes", async () => {
  const document = (await api.get("/openapi.json").expect(200)).body;
  await SwaggerParser.validate(structuredClone(document));
  const paths = document.paths[route];
  expect(Object.keys(paths).sort()).toEqual(["get", "post"]);
  const person = await account();
  const created = await create(person, measurement()).expect(201);
  const data = (operation: string, status: number) =>
    paths[operation].responses[status].content["application/json"].schema
      .properties.data;
  const fields = Object.keys(created.body.data).sort();
  expect(fields).toEqual([...data("post", 201).required].sort());
  expect(fields).toEqual([...data("get", 200).items.required].sort());
  const accepted =
    paths.post.requestBody.content["application/json"].schema.properties;
  expect(Object.keys(accepted).sort()).toEqual([
    "externalId",
    "measuredAt",
    "notes",
    "unit",
    "value",
  ]);
  expect(
    paths.get.parameters.map((item: { name: string }) => item.name),
  ).toEqual(["limit", "cursor", "from", "to"]);
});

const syncRoute = "/api/v1/glucose/sync";

function sync(person: Person, query: object = {}, target: Api = api) {
  return target
    .get(syncRoute)
    .set("Authorization", `Bearer ${person.token}`)
    .query(query);
}

async function anotherSession(person: Person): Promise<Person> {
  const user = await db.client.user.findUniqueOrThrow({
    where: { id: person.userId },
  });
  const login = await api
    .post("/api/v1/auth/login")
    .send({ email: user.emailNormalized, password })
    .expect(200);
  return { userId: person.userId, token: String(login.body.data.accessToken) };
}

test("F5-01 reauthorizes every page, including sessions expired before the JWT", async () => {
  await api.get(syncRoute).expect(401);
  await api.get(syncRoute).set("Authorization", "Bearer invalid").expect(401);
  for (const state of ["expired", "revoked", "disabled"]) {
    const person = await account();
    const first = await sync(person).expect(200);
    expect(first.body.data).toEqual([]);
    expect(first.body.meta.revision).toBe("0");
    if (state === "disabled") {
      await db.client.user.update({
        where: { id: person.userId },
        data: { status: "disabled" },
      });
    } else {
      await db.client.session.updateMany({
        where: { userId: person.userId },
        data:
          state === "expired"
            ? { expiresAt: new Date(time + 1000) }
            : { revokedAt: new Date(time) },
      });
    }
    time += 2000;
    await sync(person, { cursor: first.body.meta.checkpoint }).expect(401);
    await create(person, measurement()).expect(401);
  }
});

test("F5-02 holds a round across pages and resumes on another device after late writes", async () => {
  const owner = await account();
  const device = await anotherSession(owner);
  const empty = await sync(owner, { limit: 1 }).expect(200);
  const originals = [];
  for (let i = 0; i < 3; i++)
    originals.push(
      (await create(owner, measurement()).expect(201)).body.data.id,
    );
  const first = await sync(owner, {
    limit: 1,
    cursor: empty.body.meta.checkpoint,
  }).expect(200);
  expect(first.body.meta.checkpoint).toBeNull();
  const cursor = first.body.meta.pagination.nextCursor;
  const [second, ...writes] = await Promise.all([
    sync(device, { limit: 1, cursor }).expect(200),
    create(
      device,
      measurement({ measuredAt: "2020-01-01T00:00:00Z" }),
      randomUUID(),
      otherApi,
    ).expect(201),
    create(owner, measurement()).expect(201),
  ]);
  const replay = await sync(owner, { limit: 1, cursor }).expect(200);
  expect(replay.body.data).toEqual(second.body.data);
  const last = await sync(owner, {
    limit: 1,
    cursor: second.body.meta.pagination.nextCursor,
  }).expect(200);
  expect([first, second, last].map((page) => page.body.data[0].id)).toEqual(
    originals,
  );
  expect(last.body.meta).toMatchObject({
    revision: "3",
    currentRevision: "5",
    pagination: { nextCursor: null },
    checkpoint: expect.any(String),
  });
  const next = await sync(device, {
    limit: 1,
    cursor: last.body.meta.checkpoint,
  }).expect(200);
  const end = await sync(device, {
    limit: 1,
    cursor: next.body.meta.pagination.nextCursor,
  }).expect(200);
  expect([next, end].map((page) => page.body.data[0].id).sort()).toEqual(
    writes.map((w) => w.body.data.id).sort(),
  );
  expect([next, end].map((page) => page.body.data[0].revision)).toEqual([
    "4",
    "5",
  ]);
  expect(
    (
      await sync(owner, { limit: 1, cursor: end.body.meta.checkpoint }).expect(
        200,
      )
    ).body.data,
  ).toEqual([]);
  expect((await history(owner).expect(200)).body.meta.revision).toBe(
    end.body.meta.revision,
  );
});

test("F5-03 isolates simultaneous owners, retries after commit and a divergent operation", async () => {
  const a = await account(),
    b = await account();
  const op = measurement({ notes: "synthetic-sync-private" });
  const key = op.externalId;
  await Promise.all(
    [create(a, op, key), create(a, op, key, otherApi), create(b, op, key)].map(
      (call) => call.expect(201),
    ),
  );
  const retry = await create(a, op, key).expect(201);
  const conflict = await create(a, { ...op, value: "2" }, key).expect(409);
  expect(conflict.text).not.toContain("synthetic-sync-private");
  const [one, two] = await Promise.all([
    sync(a).expect(200),
    sync(b).expect(200),
  ]);
  expect(one.body.data).toEqual([{ ...retry.body.data, revision: "1" }]);
  expect(two.body.data[0].id).not.toBe(retry.body.data.id);
  expect(
    await db.client.glucoseOutboxEvent.count({ where: { ownerId: a.userId } }),
  ).toBe(1);
  expect(await revision(a)).toBe(1n);
  const cursor = one.body.meta.checkpoint;
  await sync(b, { cursor }).expect(400);
  await sync(a, { cursor, limit: 2 }).expect(400);
  await sync(a, { cursor: cursor + "x" }).expect(400);
  await sync(a, { cursor }, otherApi).expect(400);
  await history(a, { cursor }).expect(422);
  for (const query of [
    { ownerId: b.userId },
    { limit: 0 },
    { limit: 101 },
    { limit: [1, 2] },
    { cursor: "x".repeat(2000) },
  ])
    await sync(a, query).expect(422);
  await sync(a).send({ query: true }).expect(422);
  await create(a, [op]).expect(422);
  await create(a, { ...op, notes: "x".repeat(17000) }).expect(413);
  for (const value of [key, a.token, cursor, "synthetic-sync-private"])
    expect(logs.join("")).not.toContain(value);
});

test("F5-04 restores from zero after expiration, preserving revisions above MAX_SAFE_INTEGER", async () => {
  const person = await account();
  const base = 9007199254740992n;
  await db.client.glucoseStream.create({
    data: { ownerId: person.userId, revision: base },
  });
  const start = await sync(person).expect(200);
  await create(person, measurement()).expect(201);
  const page = await sync(person, {
    cursor: start.body.meta.checkpoint,
  }).expect(200);
  expect(page.body.data[0].revision).toBe(String(base + 1n));
  time += 86400000;
  const fresh = await anotherSession(person);
  await sync(fresh, { cursor: page.body.meta.checkpoint }).expect(400);
  const full = await sync(fresh).expect(200);
  expect(full.body.data).toEqual(page.body.data);
  expect(full.headers["cache-control"]).toContain("no-store");
  const doc = (await api.get("/openapi.json").expect(200)).body.paths[syncRoute]
    .get;
  const schema = doc.responses["200"].content["application/json"].schema;
  expect(Object.keys(full.body.data[0]).sort()).toEqual(
    [...schema.properties.data.items.required].sort(),
  );
});

test("F5-05 syncs imported readings but refuses the device credential", async () => {
  const owner = await account();
  const source = await api
    .post("/api/v1/glucose/sources")
    .set("Authorization", "Bearer " + owner.token)
    .expect(201);
  const header = createHash("sha1")
    .update(source.body.data.secret)
    .digest("hex");
  await api.get(syncRoute).set("api-secret", header).expect(401);
  await api
    .get(syncRoute)
    .set("Authorization", "Bearer " + header)
    .expect(401);
  const batch = Array.from({ length: 100 }, (_, i) =>
    sgvEntry(time - i * 300000, 100 + i),
  );
  await api
    .post("/api/v1/glucose/xdrip/v1/entries")
    .set("api-secret", header)
    .send(batch)
    .expect(200);
  const result = await sync(owner, { limit: 100 }).expect(200);
  expect(result.body.data).toHaveLength(100);
  expect(result.body.data[0].source).toBe("xdrip");
  expect(result.body.data[99].revision).toBe("100");
  expect(result.body.meta.pagination.nextCursor).toBeNull();
  expect(logs.join("")).not.toContain(header);
});

test("F5-06 sustained reads and a burst preserve every page or signal backpressure", async () => {
  const owner = await account();
  await create(owner, measurement()).expect(201);
  const durations: number[] = [];
  let limited = 0;
  async function pull() {
    const start = performance.now();
    const page = await sync(owner);
    if (page.status === 429) {
      expect(page.body.code).toBe("SYNC_LIMIT_REACHED");
      expect(page.headers["retry-after"]).toBe("1");
      limited++;
      return;
    }
    expect(page.status).toBe(200);
    expect(
      page.body.data.map((row: { revision: string }) => row.revision),
    ).toEqual(["1"]);
    durations.push(performance.now() - start);
  }
  for (let round = 0; round < 20; round++) await Promise.all([pull(), pull()]);
  expect(limited).toBe(0);
  await Promise.all(Array.from({ length: 12 }, pull));
  await sync(owner).expect(200);
  durations.sort((a, b) => a - b);
  console.info("F5 load", {
    ok: durations.length,
    limited,
    p95ms: Math.ceil(durations[Math.ceil(durations.length * 0.95) - 1] ?? 0),
  });
});

test("F5-07 a failed snapshot is sanitized and does not consume the checkpoint", async () => {
  const person = await account();
  let unavailable = false;
  const target = await client({
    ...db,
    snapshot: async (read) => {
      if (unavailable)
        throw new DependencyUnavailable({
          cause: new Error("synthetic-failure-private"),
        });
      return db.snapshot(read);
    },
  });
  const first = await sync(person, {}, target).expect(200);
  const cursor = first.body.meta.checkpoint;
  await create(person, measurement()).expect(201);
  unavailable = true;
  const failed = await sync(person, { cursor }, target).expect(503);
  expect(failed.body.code).toBe("DEPENDENCY_UNAVAILABLE");
  expect(failed.text).not.toContain("synthetic-failure-private");
  unavailable = false;
  const retry = await sync(person, { cursor }, target).expect(200);
  expect(retry.body.data).toHaveLength(1);
  expect(logs.join("")).toContain('"operation":"glucose.sync"');
  expect(logs.join("")).not.toContain(cursor);
  expect(logs.join("")).not.toContain("synthetic-failure-private");
});
