import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { type AddressInfo, createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import SwaggerParser from "@apidevtools/swagger-parser";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import pg from "pg";
import { pino } from "pino";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { createApp } from "../../src/app.js";
import { composeApi } from "../../src/bootstrap/api.js";
import { apiDocument } from "../../src/bootstrap/openapi.js";
import { createDatabase } from "../../src/infra/database/database.js";
import { DependencyUnavailable } from "../../src/shared/errors/dependency_unavailable.js";
import { ephemeralKeys } from "../fixtures/ephemeral_keys.mjs";
import { prismaMigration } from "../fixtures/migrate.js";

const route = "/api/v1/insulin/administrations";
const migration = "20261231000100_insulin";
const password = "senha sintética longa";
const env = {
  ...ephemeralKeys().env,
  EYVO_AUTH_LOGIN_IP_LIMIT: "1000",
  EYVO_AUTH_LOGIN_ACCOUNT_LIMIT: "1000",
  EYVO_AUTH_REGISTER_IP_LIMIT: "1000",
};
type Api = ReturnType<typeof request>;
type Person = { userId: string; email: string; token: string };

let container: StartedPostgreSqlContainer | undefined;
let db: ReturnType<typeof createDatabase>;
let otherDb: ReturnType<typeof createDatabase>;
let sql: pg.Client;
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

function assertNoDrift(url: string) {
  prismaMigration(
    url,
    "migrate",
    "diff",
    "--from-config-datasource",
    "--to-schema",
    "prisma/schema.prisma",
    "--exit-code",
  );
}

beforeAll(async () => {
  container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const url = container.getConnectionUri();
  prismaMigration(url, "migrate", "deploy");
  assertNoDrift(url);
  db = createDatabase(url);
  otherDb = createDatabase(url);
  sql = new pg.Client({ connectionString: url });
  await sql.connect();
});

afterAll(async () => {
  try {
    await Promise.all([db?.close(), otherDb?.close(), sql?.end()]);
  } finally {
    await container?.stop();
  }
});

beforeEach(async () => {
  time = Date.parse("2026-12-31T12:00:00.000Z");
  logs = [];
  [api, otherApi] = await Promise.all([client(db), client(otherDb)]);
});

async function login(email: string, target: Api = api) {
  const reply = await target
    .post("/api/v1/auth/login")
    .send({ email, password })
    .expect(200);
  return String(reply.body.data.accessToken);
}

async function account(target: Api = api): Promise<Person> {
  const email = `${randomUUID()}@example.invalid`;
  await target
    .post("/api/v1/auth/register")
    .send({ email, password })
    .expect(200);
  const token = await login(email, target);
  const me = await target
    .get("/api/v1/users/me")
    .set("Authorization", `Bearer ${token}`)
    .expect(200);
  return { userId: String(me.body.data.id), email, token };
}

function administration(changes: Record<string, unknown> = {}) {
  return {
    externalId: randomUUID(),
    administeredAt: "2026-12-31T11:30:00.000Z",
    insulinType: "rapid_acting",
    dose: "1.25",
    unit: "U",
    method: "pen",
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

function history(person: Person, query: object = {}, target: Api = api) {
  return target
    .get(route)
    .set("Authorization", `Bearer ${person.token}`)
    .query(query);
}

function stored(person: Person) {
  return db.client.insulinAdministration.count({
    where: { ownerId: person.userId },
  });
}

test("T01 T02 registers every field and returns it in the history", async () => {
  const person = await account();
  const notes = " observação sintética ";
  const body = administration({
    insulinType: "long_acting",
    method: "syringe",
    route: "subcutaneous",
    notes,
  });
  const created = await create(person, body).expect(201);
  expect(created.body.data).toEqual({
    ...body,
    id: expect.any(String),
    createdAt: "2026-12-31T12:00:00.000Z",
  });
  expect(created.body.meta.requestId).toBe(created.headers["x-request-id"]);
  const listing = await history(person).expect(200);
  expect(listing.body.data).toEqual([created.body.data]);
  expect(listing.body.meta.pagination).toEqual({ nextCursor: null });
  const row = await db.client.insulinAdministration.findUniqueOrThrow({
    where: { id: created.body.data.id },
  });
  expect(row).toMatchObject({
    ownerId: person.userId,
    actorId: person.userId,
    externalId: body.externalId,
    administeredAt: new Date(body.administeredAt),
    insulinType: "long_acting",
    unit: "U",
    method: "syringe",
    route: "subcutaneous",
    notes,
    createdAt: new Date(time),
  });
});

test("T03 stores and returns decimals without loss", async () => {
  const person = await account();
  for (const [sent, kept, column] of [
    ["0.0001", "0.0001", "0.0001"],
    ["99999999.9999", "99999999.9999", "99999999.9999"],
    ["2.500", "2.5", "2.5000"],
  ] as const) {
    const created = await create(person, administration({ dose: sent })).expect(
      201,
    );
    expect(created.body.data.dose).toBe(kept);
    const { rows } = await sql.query(
      "SELECT dose::text AS dose FROM insulin_administrations WHERE id = $1",
      [created.body.data.id],
    );
    expect(rows).toEqual([{ dose: column }]);
  }
});

test("T04-T08 rejects invalid input without persisting or echoing it", async () => {
  const person = await account();
  const marker = "PRIVATE_NOTE_SYNTHETIC";
  const invalid: Record<string, unknown>[] = [
    { dose: 1 },
    { dose: "0" },
    { dose: "-1" },
    { dose: "NaN" },
    { dose: "Infinity" },
    { dose: "1.00001" },
    { dose: "100000000" },
    { unit: "mg" },
    { insulinType: "unknown" },
    { method: "inhaler" },
    { route: "oral" },
    { administeredAt: "2026-12-31T11:30:00" },
    { administeredAt: "2026-12-31T08:30:00-03:00" },
    { administeredAt: "2026-02-30T11:30:00Z" },
    { externalId: undefined },
    { administeredAt: undefined },
    { insulinType: undefined },
    { dose: undefined },
    { unit: undefined },
    { method: undefined },
    { notes: "" },
    { notes: "x".repeat(501) },
    { notes: `${marker}\0` },
    { dose: marker },
    { method: marker },
    { [marker]: marker },
  ];
  for (const change of invalid) {
    const reply = await create(person, administration(change));
    expect(reply.status, JSON.stringify(change)).toBe(422);
    expect(reply.body.code).toBe("VALIDATION_ERROR");
    expect(reply.headers["content-type"]).toContain("problem+json");
    expect(reply.text).not.toContain(marker);
  }
  const auth = `Bearer ${person.token}`;
  await api
    .post(route)
    .set("Authorization", auth)
    .send(administration())
    .expect(422);
  await create(person, administration(), "short").expect(422);
  await create(person, administration()).query({ x: "1" }).expect(422);
  await create(person, administration({ notes: "x".repeat(17000) })).expect(
    413,
  );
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
    { from: "2026-12-31" },
    { from: "2026-12-31T11:00:00Z", to: "2026-12-31T11:00:00Z" },
  ]) {
    await history(person, query).expect(422);
  }
  await history(person).send({ x: 1 }).expect(422);
  expect(await stored(person)).toBe(0);
  // T37: the requests were logged, without what they carried.
  expect(logs.length).toBeGreaterThan(0);
  for (const secret of [marker, person.token]) {
    expect(logs.join("")).not.toContain(secret);
  }
});

test("refuses an instant 1 ms after the clock and accepts the clock itself", async () => {
  const person = await account();
  const reply = await create(
    person,
    administration({ administeredAt: new Date(time + 1).toISOString() }),
  ).expect(422);
  expect(reply.body.code).toBe("VALIDATION_ERROR");
  expect(await stored(person)).toBe(0);
  const administeredAt = new Date(time).toISOString();
  const created = await create(
    person,
    administration({ administeredAt }),
  ).expect(201);
  expect(created.body.data.administeredAt).toBe(administeredAt);
  expect(await stored(person)).toBe(1);
});

test("T09-T12 denies missing, invalid, expired and revoked sessions", async () => {
  const before = await db.client.insulinAdministration.count();
  for (const reply of [
    await api.get(route).expect(401),
    await api
      .post(route)
      .set("Idempotency-Key", randomUUID())
      .send(administration())
      .expect(401),
    await api.get(route).set("Authorization", "Bearer a.b.c").expect(401),
  ]) {
    expect(reply.body.code).toBe("UNAUTHENTICATED");
  }
  for (const state of ["expired", "revoked", "disabled"]) {
    const person = await account();
    await history(person).expect(200);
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
    await history(person).expect(401);
    await create(person, administration()).expect(401);
  }
  expect(await db.client.insulinAdministration.count()).toBe(before);
});

test("T13 T14 isolates owners and refuses owner manipulation", async () => {
  const first = await account();
  const second = await account();
  const mine = await create(first, administration({ dose: "1" })).expect(201);
  await create(first, administration({ dose: "3" })).expect(201);
  const theirs = await create(second, administration({ dose: "2" })).expect(
    201,
  );
  expect((await history(second).expect(200)).body.data).toEqual([
    theirs.body.data,
  ]);
  for (const field of ["ownerId", "actorId", "userId"]) {
    await create(second, administration({ [field]: first.userId })).expect(422);
    await history(second, { [field]: first.userId }).expect(422);
  }
  const page = await history(first, { limit: 1 }).expect(200);
  await history(second, {
    limit: 1,
    cursor: page.body.meta.pagination.nextCursor,
  }).expect(422);
  expect(await stored(first)).toBe(2);
  expect(await stored(second)).toBe(1);

  // The database also refuses a key that points to another owner's record.
  await expect(
    sql.query(
      `INSERT INTO insulin_idempotency_keys
         (actor_id, owner_id, operation, key, body_hash, administration_id, expires_at)
       VALUES ($1, $1, 'insulin_administration.create', $2, $3, $4, now() + interval '1 day')`,
      [second.userId, randomUUID(), Buffer.alloc(32), mine.body.data.id],
    ),
  ).rejects.toMatchObject({
    code: "23503",
    constraint: "insulin_idempotency_keys_owner_id_administration_id_fkey",
  });
});

test("T15 replays sequential and concurrent resends as one record", async () => {
  const person = await account();
  const body = administration({ dose: "4" });
  const key = randomUUID();
  const original = await create(person, body, key).expect(201);
  const respelled = await create(
    person,
    {
      ...body,
      externalId: body.externalId.toUpperCase(),
      administeredAt: "2026-12-31T11:30:00Z",
      dose: "4.0",
      route: null,
      notes: null,
    },
    key,
  ).expect(201);
  const otherKey = await create(person, body).expect(201);
  expect(respelled.body.data).toEqual(original.body.data);
  expect(otherKey.body.data).toEqual(original.body.data);
  expect(await stored(person)).toBe(1);

  for (const sameKey of [true, false]) {
    const concurrent = await account();
    const shared = administration();
    const sharedKey = randomUUID();
    const replies = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        create(
          concurrent,
          shared,
          sameKey ? sharedKey : randomUUID(),
          index % 2 ? otherApi : api,
        ),
      ),
    );
    expect(replies.map((reply) => reply.status)).toEqual(Array(8).fill(201));
    expect(new Set(replies.map((reply) => reply.body.data.id)).size).toBe(1);
    expect(await stored(concurrent)).toBe(1);
  }
});

test("T16 T17 conflicts on divergent content, scoped by owner", async () => {
  const person = await account();
  const other = await account();
  const body = administration();
  const key = randomUUID();
  const original = await create(person, body, key).expect(201);
  const reused = await create(person, { ...body, dose: "9" }, key).expect(409);
  expect(reused.body.code).toBe("IDEMPOTENCY_KEY_REUSED");
  const divergent = await create(person, { ...body, dose: "9" }).expect(409);
  expect(divergent.body.code).toBe("EXTERNAL_ID_CONFLICT");

  const foreign = await create(other, { ...body, dose: "9" }, key).expect(201);
  expect(foreign.body.data.id).not.toBe(original.body.data.id);

  const raceKey = randomUUID();
  const byKey = await Promise.all([
    create(person, administration({ dose: "1" }), raceKey),
    create(person, administration({ dose: "2" }), raceKey, otherApi),
  ]);
  expect(byKey.map((reply) => reply.status).sort()).toEqual([201, 409]);

  const externalId = randomUUID();
  const byExternalId = await Promise.all([
    create(person, administration({ externalId, dose: "1" })),
    create(
      person,
      administration({ externalId, dose: "2" }),
      randomUUID(),
      otherApi,
    ),
  ]);
  expect(byExternalId.map((reply) => reply.status).sort()).toEqual([201, 409]);
  expect(await stored(person)).toBe(3);
});

test("keeps the external identifier after the key retention ends", async () => {
  const person = await account();
  const body = administration();
  const key = randomUUID();
  const original = await create(person, body, key).expect(201);
  time += 24 * 60 * 60 * 1000;
  person.token = await login(person.email);
  const late = await create(person, body, key).expect(201);
  expect(late.body.data).toEqual(original.body.data);
  expect(await stored(person)).toBe(1);
  await create(person, administration(), key).expect(409);
  time += 24 * 60 * 60 * 1000;
  person.token = await login(person.email);
  await create(person, administration(), key).expect(201);
  expect(await stored(person)).toBe(2);
});

test("orders late records, breaks ties, filters and paginates", async () => {
  const person = await account();
  expect((await history(person).expect(200)).body.data).toEqual([]);
  const instants = [
    "2026-12-31T11:00:00.000Z",
    "2026-12-31T10:00:00.000Z",
    "2026-12-31T10:00:00.000Z",
    "2026-12-31T10:00:00.000Z",
    "2020-01-01T00:00:00.000Z",
    "2026-12-31T09:00:00.000Z",
  ];
  const created: { id: string; administeredAt: string }[] = [];
  for (const administeredAt of instants) {
    const reply = await create(
      person,
      administration({ administeredAt }),
    ).expect(201);
    created.push(reply.body.data);
  }
  const expected = [...created]
    .sort(
      (a, b) =>
        b.administeredAt.localeCompare(a.administeredAt) ||
        b.id.localeCompare(a.id),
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
    from: "2026-12-31T10:00:00Z",
    to: "2026-12-31T11:00:00Z",
  };
  expect(await walk({ limit: 2, ...interval })).toEqual(expected.slice(1, 4));

  const first = await history(person, { limit: 2 }).expect(200);
  const cursor = String(first.body.meta.pagination.nextCursor);
  await history(person, { limit: 3, cursor }).expect(422);
  await history(person, { limit: 2, cursor, ...interval }).expect(422);
  // Another process has its own secret.
  await history(person, { limit: 2, cursor }, otherApi).expect(422);
  time += 15 * 60 * 1000;
  person.token = await login(person.email);
  await history(person, { limit: 2, cursor }).expect(422);
});

test("rolls back a failed write and keeps content out of logs", async () => {
  const person = await account();
  const notes = "PRIVATE_INSULIN_NOTE";
  const body = administration({ dose: "7.3519", notes });
  const key = randomUUID();
  await sql.query(
    "ALTER TABLE insulin_idempotency_keys ADD CONSTRAINT test_reject_key CHECK (false) NOT VALID",
  );
  try {
    const failed = await create(person, body, key).expect(500);
    expect(failed.body.code).toBe("INTERNAL_ERROR");
    expect(failed.text).not.toContain("test_reject_key");
    expect(await stored(person)).toBe(0);
  } finally {
    await sql.query(
      "ALTER TABLE insulin_idempotency_keys DROP CONSTRAINT test_reject_key",
    );
  }
  await create(person, body, key).expect(201);
  await create(person, { ...body, dose: "8" }, key).expect(409);
  await history(person).expect(200);
  for (const secret of [body.dose, notes, key, person.token]) {
    expect(logs.join("")).not.toContain(secret);
  }
});

test("answers 503 while the table is locked and accepts the retry once", async () => {
  const person = await account();
  const body = administration();
  const key = randomUUID();
  await sql.query("BEGIN");
  try {
    await sql.query(
      "LOCK TABLE insulin_administrations IN ACCESS EXCLUSIVE MODE",
    );
    for (const reply of [
      await create(person, body, key).expect(503),
      await history(person).expect(503),
    ]) {
      expect(reply.body.code).toBe("DEPENDENCY_UNAVAILABLE");
      expect(reply.text).not.toContain("insulin_administrations");
    }
  } finally {
    await sql.query("ROLLBACK");
  }
  expect(await stored(person)).toBe(0);
  await create(person, body, key).expect(201);
  expect(await stored(person)).toBe(1);
});

test("a response lost after commit is recovered without a second dose", async () => {
  const person = await account();
  let lose = true;
  const target = await client({
    ...db,
    transaction: async (run) => {
      const result = await db.transaction(run);
      const outcome = result as { status?: string } | null | undefined;
      if (lose && outcome?.status === "stored") {
        lose = false;
        throw new DependencyUnavailable({
          cause: new Error("synthetic-private-cause"),
        });
      }
      return result;
    },
  });
  const body = administration();
  const key = randomUUID();
  const failed = await create(person, body, key, target).expect(503);
  expect(failed.text).not.toContain("synthetic-private-cause");
  expect(await stored(person)).toBe(1);
  await create(person, body, key, target).expect(201);
  expect(await stored(person)).toBe(1);
  expect(logs.join("")).not.toContain("synthetic-private-cause");
});

test("the database enforces the constraints of an administration", async () => {
  const person = await account();
  const externalId = randomUUID();
  const insert = (changes: Record<string, string> = {}) => {
    const row = {
      owner_id: person.userId,
      actor_id: person.userId,
      external_id: randomUUID(),
      administered_at: "2026-12-31T11:00:00Z",
      insulin_type: "other",
      dose: "1",
      unit: "U",
      method: "other",
      route: "other",
      ...changes,
    };
    const columns = Object.keys(row);
    return sql.query(
      `INSERT INTO insulin_administrations (${columns.join(",")})
       VALUES (${columns.map((_, index) => `$${index + 1}`).join(",")})`,
      Object.values(row),
    );
  };
  await insert({ external_id: externalId });
  for (const [column, value] of [
    ["dose", "0"],
    ["dose", "-1"],
    ["dose", "NaN"],
    ["unit", "mg"],
    ["insulin_type", "unknown"],
    ["method", "inhaler"],
    ["route", "oral"],
  ] as const) {
    await expect(
      insert({ [column]: value }),
      `${column}=${value}`,
    ).rejects.toMatchObject({
      code: "23514",
      constraint: `insulin_administrations_${column}_check`,
    });
  }
  await expect(insert({ external_id: externalId })).rejects.toMatchObject({
    code: "23505",
  });
  await expect(insert({ owner_id: randomUUID() })).rejects.toMatchObject({
    code: "23503",
  });
  await expect(
    sql.query("DELETE FROM users WHERE id = $1", [person.userId]),
  ).rejects.toMatchObject({ code: "23503" });

  // T31: the key table limits the digest size and the retention interval.
  const { rows } = await sql.query<{ id: string }>(
    "SELECT id FROM insulin_administrations WHERE owner_id = $1",
    [person.userId],
  );
  const insertKey = (hashSize: number, expiresAt: string) =>
    sql.query(
      `INSERT INTO insulin_idempotency_keys
         (actor_id, owner_id, operation, key, body_hash, administration_id, created_at, expires_at)
       VALUES ($1, $1, 'insulin_administration.create', $2, $3, $4, '2026-12-31T12:00:00Z', $5)`,
      [
        person.userId,
        randomUUID(),
        Buffer.alloc(hashSize),
        rows[0]?.id,
        expiresAt,
      ],
    );
  await insertKey(32, "2027-01-01T12:00:00Z");
  for (const size of [31, 33]) {
    await expect(insertKey(size, "2027-01-01T12:00:00Z")).rejects.toMatchObject(
      {
        code: "23514",
        constraint: "insulin_idempotency_keys_hash_check",
      },
    );
  }
  for (const expiresAt of ["2026-12-31T12:00:00Z", "2026-12-31T11:59:59Z"]) {
    await expect(insertKey(32, expiresAt)).rejects.toMatchObject({
      code: "23514",
      constraint: "insulin_idempotency_keys_time_check",
    });
  }
});

// A fixed host port: an ephemeral one may change when the container restarts.
async function freePort() {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, resolve);
  });
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

function docker(...args: string[]) {
  return execFileSync("docker", args, {
    encoding: "utf8",
    timeout: 60_000,
  }).trim();
}

// A short-lived connection, so none stays open while the server is stopped.
async function queryOnce(url: string, text: string) {
  const direct = new pg.Client({
    connectionString: url,
    connectionTimeoutMillis: 1000,
    query_timeout: 1000,
  });
  await direct.connect();
  try {
    return await direct.query(text);
  } finally {
    await direct.end();
  }
}

async function waitForDatabase(url: string) {
  const deadline = Date.now() + 30_000;
  for (;;) {
    try {
      await queryOnce(url, "SELECT 1");
      return;
    } catch (error) {
      if (Date.now() >= deadline) throw error;
      await delay(250);
    }
  }
}

test("T33 answers 503 when a disposable database really goes down and recovers", async () => {
  // Its own container: stopping it cannot affect the other tests.
  const port = await freePort();
  const outage = await new PostgreSqlContainer("postgres:17-alpine")
    .withExposedPorts({ container: 5432, host: port })
    .start();
  const id = outage.getId();
  let database: ReturnType<typeof createDatabase> | undefined;
  try {
    expect(outage.getMappedPort(5432)).toBe(port);
    const url = outage.getConnectionUri();
    prismaMigration(url, "migrate", "deploy");
    database = createDatabase(url);
    const target = await client(database);
    const person = await account(target);
    const notes = "PRIVATE_OUTAGE_NOTE";
    const body = administration({ notes, dose: "7.3519" });
    const key = randomUUID();
    const original = await create(person, body, key, target).expect(201);
    const rows = "SELECT * FROM insulin_administrations ORDER BY id";
    const before = (await queryOnce(url, rows)).rows;
    expect(before).toHaveLength(1);

    docker("stop", id);
    expect(docker("inspect", "--format", "{{.State.Running}}", id)).toBe(
      "false",
    );

    for (const reply of [
      await create(person, body, key, target).expect(503),
      await history(person, {}, target).expect(503),
    ]) {
      expect(reply.body.code).toBe("DEPENDENCY_UNAVAILABLE");
      expect(reply.text).not.toContain(notes);
    }

    docker("start", id);
    expect(docker("port", id, "5432/tcp")).toMatch(
      new RegExp(`:${port}$`, "m"),
    );
    await waitForDatabase(url);

    // Same API, pool, owner and token as before the outage.
    const otherKey = randomUUID();
    for (const retryKey of [key, otherKey]) {
      const retry = await create(person, body, retryKey, target).expect(201);
      expect(retry.body.data).toEqual(original.body.data);
    }
    const divergent = { ...body, dose: "8.4627" };
    const reused = await create(person, divergent, key, target).expect(409);
    expect(reused.body.code).toBe("IDEMPOTENCY_KEY_REUSED");
    const conflict = await create(
      person,
      divergent,
      randomUUID(),
      target,
    ).expect(409);
    expect(conflict.body.code).toBe("EXTERNAL_ID_CONFLICT");

    const listing = await history(person, {}, target).expect(200);
    expect(listing.body.data).toEqual([original.body.data]);
    expect((await queryOnce(url, rows)).rows).toEqual(before);
    await expect(
      queryOnce(
        url,
        `INSERT INTO insulin_administrations
           (owner_id, actor_id, external_id, administered_at, insulin_type, dose, unit, method)
         SELECT owner_id, actor_id, external_id, administered_at, insulin_type, dose, unit, method
         FROM insulin_administrations`,
      ),
    ).rejects.toMatchObject({ code: "23505" });

    for (const secret of [
      notes,
      key,
      otherKey,
      person.token,
      password,
      body.dose,
      divergent.dose,
    ]) {
      expect(logs.join("")).not.toContain(secret);
    }
  } finally {
    try {
      await database?.close();
    } finally {
      // Removes only this test's container, running or stopped.
      docker("rm", "--force", "--volumes", id);
    }
  }
}, 180_000);

test("the OpenAPI document describes the implemented routes", async () => {
  const document = (await api.get("/openapi.json").expect(200)).body;
  await SwaggerParser.validate(structuredClone(document));
  const paths = document.paths[route];
  expect(Object.keys(paths).sort()).toEqual(["get", "post"]);
  const person = await account();
  const created = await create(person, administration()).expect(201);
  const data = (operation: string, status: number) =>
    paths[operation].responses[status].content["application/json"].schema
      .properties.data;
  const fields = Object.keys(created.body.data).sort();
  expect(fields).toEqual([...data("post", 201).required].sort());
  expect(fields).toEqual([...data("get", 200).items.required].sort());
  const accepted =
    paths.post.requestBody.content["application/json"].schema.properties;
  expect(Object.keys(accepted).sort()).toEqual(
    fields.filter((field) => field !== "id" && field !== "createdAt"),
  );
  expect(
    paths.get.parameters.map((item: { name: string }) => item.name),
  ).toEqual(["limit", "cursor", "from", "to"]);
});

async function snapshot(source: pg.Client) {
  const tables = [
    "users",
    "credentials",
    "sessions",
    "glucose_sources",
    "glucose_streams",
    "glucose_readings",
    "glucose_idempotency_keys",
    "glucose_outbox_events",
  ];
  const result: Record<string, string[]> = {};
  for (const table of tables) {
    const { rows } = await source.query<{ row: string }>(
      `SELECT row_to_json(t)::text AS row FROM ${table} t ORDER BY id`,
    );
    result[table] = rows.map((item) => item.row);
  }
  return result;
}

test("upgrades a populated F5 database, preserving data and without drift", async () => {
  await sql.query("CREATE DATABASE upgrade_f5");
  const address = new URL(String(container?.getConnectionUri()));
  address.pathname = "/upgrade_f5";
  const url = address.toString();
  const directory = mkdtempSync(join(tmpdir(), "eyvo-f5-"));
  let database: ReturnType<typeof createDatabase> | undefined;
  let direct: pg.Client | undefined;
  try {
    // Published F5 has no insulin migration, nor any later one.
    const later = [migration, "20270101000100_nutrition"];
    cpSync("prisma/schema.prisma", join(directory, "schema.prisma"));
    cpSync("prisma/migrations", join(directory, "migrations"), {
      recursive: true,
      filter: (path) => !later.includes(basename(path)),
    });
    prismaMigration(
      url,
      "migrate",
      "deploy",
      "--schema",
      join(directory, "schema.prisma"),
    );
    direct = new pg.Client({ connectionString: url });
    await direct.connect();
    const table = () =>
      direct?.query(
        "SELECT to_regclass('insulin_administrations')::text AS name",
      );
    expect((await table())?.rows).toEqual([{ name: null }]);

    database = createDatabase(url);
    const target = await client(database);
    const person = await account(target);
    const reading = await target
      .post("/api/v1/glucose/readings")
      .set("Authorization", `Bearer ${person.token}`)
      .set("Idempotency-Key", randomUUID())
      .send({
        externalId: randomUUID(),
        measuredAt: "2026-12-31T11:00:00.000Z",
        value: "100",
        unit: "mg/dL",
      })
      .expect(201);
    const before = await snapshot(direct);
    expect(before.glucose_readings).toHaveLength(1);

    prismaMigration(url, "migrate", "deploy");
    prismaMigration(url, "migrate", "deploy");
    assertNoDrift(url);

    expect((await table())?.rows).toEqual([
      { name: "insulin_administrations" },
    ]);
    expect(await snapshot(direct)).toEqual(before);
    const readings = await target
      .get("/api/v1/glucose/readings")
      .set("Authorization", `Bearer ${person.token}`)
      .expect(200);
    expect(readings.body.data).toEqual([reading.body.data]);
    await create(person, administration(), randomUUID(), target).expect(201);
  } finally {
    await database?.close();
    await direct?.end();
    rmSync(directory, { recursive: true, force: true });
  }
});
