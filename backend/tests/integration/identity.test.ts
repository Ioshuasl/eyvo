import { createHash, randomUUID } from "node:crypto";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import request from "supertest";
import { pino } from "pino";
import argon2 from "argon2";
import { decodeJwt, SignJWT } from "jose";
import { createApp } from "../../src/app.js";
import { composeApi } from "../../src/bootstrap/api.js";
import { apiDocument } from "../../src/bootstrap/openapi.js";
import { createDatabase } from "../../src/infra/database/database.js";
import { ephemeralKeys } from "../fixtures/ephemeral_keys.mjs";
import { prismaMigration } from "../fixtures/migrate.js";

const root = "/api/v1";
const password = " senha sintética longa ";
const otherPassword = "outra senha sintética";
const keys = ephemeralKeys();
const env = {
  ...keys.env,
  EYVO_AUTH_LOGIN_IP_LIMIT: "1000",
  EYVO_AUTH_LOGIN_ACCOUNT_LIMIT: "1000",
  EYVO_AUTH_REGISTER_IP_LIMIT: "1000",
  EYVO_AUTH_REFRESH_IP_LIMIT: "1000",
};
let container: StartedPostgreSqlContainer | undefined;
let db: ReturnType<typeof createDatabase>;
let otherDb: ReturnType<typeof createDatabase>;
let api: ReturnType<typeof request>;
let otherApi: ReturnType<typeof request>;
let time: number;
let logs: string[];
let migrationReplay: string;

function refreshDigest(value: string): Buffer {
  return createHash("sha256").update(Buffer.from(value, "base64url")).digest();
}

async function client(
  database: ReturnType<typeof createDatabase>,
  config = env,
) {
  const mount = await composeApi(database, config, () => new Date(time));
  return request(
    createApp(
      database.probe,
      pino(
        { base: null },
        {
          write: (line: string) => {
            logs.push(line);
          },
        },
      ),
      true,
      { mount, document: apiDocument },
    ),
  );
}

beforeAll(async () => {
  container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const url = container.getConnectionUri();
  prismaMigration(url, "migrate", "deploy");
  migrationReplay = prismaMigration(url, "migrate", "deploy");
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
  time = Date.parse("2026-12-13T12:00:00.000Z");
  logs = [];
  [api, otherApi] = await Promise.all([client(db), client(otherDb)]);
});

function email(): string {
  return `${randomUUID()}@example.invalid`;
}

function register(address: string, value = password, target = api) {
  return target
    .post(`${root}/auth/register`)
    .send({ email: address, password: value });
}

async function login(address: string, target = api) {
  const response = await target
    .post(`${root}/auth/login`)
    .send({ email: address, password })
    .expect(200);
  const { accessToken, refreshToken, expiresIn, refreshExpiresAt } =
    response.body.data;
  const claims = decodeJwt(accessToken);
  const sid = claims.sid;
  if (typeof sid !== "string" || !claims.sub)
    throw new Error("Missing subject");
  return {
    accessToken: String(accessToken),
    refreshToken: String(refreshToken),
    sid,
    userId: claims.sub,
    expiresIn,
    refreshExpiresAt,
  };
}

async function account() {
  const address = email();
  await register(address).expect(200);
  return { address, ...(await login(address)) };
}

function refresh(refreshToken: string, target = api) {
  return target.post(`${root}/auth/refresh`).send({ refreshToken });
}

function me(access: string) {
  return api.get(`${root}/users/me`).set("Authorization", `Bearer ${access}`);
}

function sessions(access: string) {
  return api
    .get(`${root}/auth/sessions`)
    .set("Authorization", `Bearer ${access}`);
}

function revoke(access: string, id: string) {
  return api
    .delete(`${root}/auth/sessions/${id}`)
    .set("Authorization", `Bearer ${access}`);
}

function logout(access: string) {
  return api
    .post(`${root}/auth/logout`)
    .set("Authorization", `Bearer ${access}`);
}

function bodyWithoutId(response: { body: Record<string, unknown> }) {
  const body = { ...response.body };
  delete body.requestId;
  return body;
}

test("T02 migration replays without pending changes and enforces identity constraints", async () => {
  expect(migrationReplay).toMatch(/no pending migrations/i);
  expect(
    await db.client
      .$queryRaw`SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL ORDER BY migration_name`,
  ).toEqual([
    { migration_name: "20261213000100_identity" },
    { migration_name: "20261222000100_glucose" },
    { migration_name: "20261223000100_ingestion" },
    { migration_name: "20261223000200_hardening" },
    { migration_name: "20261231000100_insulin" },
    { migration_name: "20270101000100_nutrition" },
  ]);
  const person = await account();
  const now = new Date(time);
  const later = new Date(time + 1000);
  await expect(
    db.client.user.create({ data: { emailNormalized: person.address } }),
  ).rejects.toMatchObject({ code: "P2002" });
  await expect(
    db.client.session.create({
      data: { userId: randomUUID(), createdAt: now, expiresAt: later },
    }),
  ).rejects.toMatchObject({ code: "P2003" });
  await expect(db.client.$executeRaw`
    INSERT INTO sessions (user_id, created_at, expires_at)
    VALUES (${person.userId}::uuid, ${now}, ${now})
  `).rejects.toMatchObject({
    code: "P2010",
    meta: {
      driverAdapterError: {
        cause: {
          code: "23514",
          message: expect.stringContaining('"sessions_time_check"'),
        },
      },
    },
  });
  await expect(db.client.$executeRaw`
    INSERT INTO refresh_tokens (session_id, token_hash, created_at, expires_at)
    SELECT id, decode('00', 'hex'), created_at, expires_at
    FROM sessions WHERE id = ${person.sid}::uuid
  `).rejects.toMatchObject({
    code: "P2010",
    meta: {
      driverAdapterError: {
        cause: {
          code: "23514",
          message: expect.stringContaining('"refresh_tokens_digest_check"'),
        },
      },
    },
  });
  await expect(
    db.client.refreshToken.create({
      data: {
        sessionId: person.sid,
        tokenHash: Buffer.alloc(32, 1),
        createdAt: now,
        expiresAt: later,
      },
    }),
  ).rejects.toMatchObject({ code: "P2002" });
  expect(
    await db.client.refreshToken.count({ where: { sessionId: person.sid } }),
  ).toBe(1);
});

test("T03/T04 normalized concurrent registration persists one PHC and never replaces it", async () => {
  const address = email();
  const replies = await Promise.all([
    register(` ${address.toUpperCase()} `).expect(200),
    register(address, password, otherApi).expect(200),
  ]);
  for (const response of replies)
    expect(response.body.data).toEqual({ received: true });
  const users = await db.client.user.findMany({
    where: { emailNormalized: address },
  });
  expect(users).toHaveLength(1);
  const user = await db.client.user.findUniqueOrThrow({
    where: { emailNormalized: address },
  });
  const credentials = await db.client.credential.findMany({
    where: { userId: user.id },
  });
  expect(credentials).toHaveLength(1);
  const credential = await db.client.credential.findUniqueOrThrow({
    where: { userId: user.id },
  });
  expect(credential.passwordHash).toMatch(/^\$argon2id\$/);
  expect(credential.passwordHash).not.toContain(password);
  expect(await argon2.verify(credential.passwordHash, password)).toBe(true);
  await register(address, otherPassword).expect(200);
  const after = await db.client.credential.findUniqueOrThrow({
    where: { userId: user.id },
  });
  expect(after).toEqual(credential);
  await login(address);
  await api
    .post(`${root}/auth/login`)
    .send({ email: address, password: otherPassword })
    .expect(401);
});

test("T05 failed credential persistence rolls back the titular", async () => {
  const address = email();
  await db.client
    .$executeRaw`ALTER TABLE credentials ADD CONSTRAINT test_insert_credential CHECK (false) NOT VALID`;
  try {
    await register(address).expect(500);
    expect(
      await db.client.user.findUnique({ where: { emailNormalized: address } }),
    ).toBeNull();
  } finally {
    await db.client
      .$executeRaw`ALTER TABLE credentials DROP CONSTRAINT test_insert_credential`;
  }
  await register(address).expect(200);
});

test("T06/T21 parser errors, unknown fields and values never leak into responses or Pino", async () => {
  const route = `${root}/auth/register`;
  const marker = "PRIVATE_VALUE_SYNTHETIC";
  const doc = await api.get("/openapi.json").expect(200);
  const contract = doc.body.paths[route].post.responses;
  const responses = [
    await api
      .post(route)
      .type("json")
      .send(`{"password":"${marker}"`)
      .expect(400),
    await api
      .post(route)
      .type("json")
      .send({ password: marker.repeat(1000) })
      .expect(413),
    await api.post(route).type("text").send(marker).expect(415),
    await api
      .post(route)
      .send({ email: email(), password: "short" })
      .expect(422),
    await api
      .post(route)
      .send({
        email: email(),
        password,
        ownerId: marker,
        role: marker,
        status: marker,
        userId: marker,
      })
      .expect(422),
  ];
  for (const reply of responses) {
    const schema =
      contract[reply.status].content["application/problem+json"].schema;
    expect(Object.keys(reply.body).sort()).toEqual([...schema.required].sort());
    expect(reply.body.code).toBe(schema.properties.code.enum[0]);
    expect(reply.headers["content-type"]).toMatch(/application\/problem\+json/);
    expect(reply.headers["cache-control"]).toBe("no-store");
    expect(reply.body.requestId).toBe(reply.headers["x-request-id"]);
    expect(reply.text).not.toContain(marker);
    expect(logs.join("")).toContain(reply.body.requestId);
  }
  const person = await account();
  const profile = await me(person.accessToken).expect(200);
  expect(Object.keys(profile.body.data).sort()).toEqual(
    doc.body.paths[`${root}/users/me`].get.responses[200].content[
      "application/json"
    ].schema.properties.data.required.sort(),
  );
  const tokenResponse = await api
    .post(`${root}/auth/login`)
    .send({ email: person.address, password })
    .expect(200);
  const loginSchema =
    doc.body.paths[`${root}/auth/login`].post.responses[200].content[
      "application/json"
    ].schema;
  expect(Object.keys(tokenResponse.body.data).sort()).toEqual(
    loginSchema.properties.data.required.sort(),
  );
  expect(tokenResponse.body.meta.requestId).toBe(
    tokenResponse.headers["x-request-id"],
  );
  expect(tokenResponse.headers["cache-control"]).toBe("no-store");
  expect(
    doc.body.paths[`${root}/auth/logout`].post.responses[204].content,
  ).toBeUndefined();
  const malformedRefresh = await refresh("not-canonical").expect(401);
  const refreshFailure =
    doc.body.paths[`${root}/auth/refresh`].post.responses[401];
  expect(malformedRefresh.body.code).toBe(
    refreshFailure.content["application/problem+json"].schema.properties.code
      .enum[0],
  );
  const rawLogs = logs.join("");
  for (const secret of [
    marker,
    password,
    person.address,
    person.accessToken,
    person.refreshToken,
    tokenResponse.body.data.accessToken,
    tokenResponse.body.data.refreshToken,
  ]) {
    expect(rawLogs).not.toContain(secret);
    expect(doc.text).not.toContain(secret);
  }
});

test("T06 passwords preserve non-BMP characters and whitespace; lone surrogates are rejected", async () => {
  const address = email();
  const unicode = ` ${"🧪".repeat(13)} `;
  await register(address, unicode).expect(200);
  await api
    .post(`${root}/auth/login`)
    .send({ email: address, password: unicode })
    .expect(200);
  await api
    .post(`${root}/auth/login`)
    .send({ email: address, password: unicode.trim() })
    .expect(401);
  await register(email(), `${password}\uD800`).expect(422);
  await api
    .post(`${root}/auth/login`)
    .send({ email: address, password: `${password}\uD800` })
    .expect(422);
});

test("T07 invalid, absent and disabled credentials have the same public result", async () => {
  const address = email();
  await register(address).expect(200);
  const invalid = (value: string, pass: string) =>
    api
      .post(`${root}/auth/login`)
      .send({ email: value, password: pass })
      .expect(401);
  const badPassword = await invalid(address, otherPassword);
  const missing = await invalid(email(), password);
  const user = await db.client.user.update({
    where: { emailNormalized: address },
    data: { status: "disabled" },
  });
  const disabled = await invalid(address, password);
  expect(bodyWithoutId(badPassword)).toEqual(bodyWithoutId(missing));
  expect(bodyWithoutId(disabled)).toEqual(bodyWithoutId(missing));
  expect(await db.client.session.count({ where: { userId: user.id } })).toBe(0);
});

test("T08/T10 independent sessions, server-derived identity, no raw refresh at rest", async () => {
  const person = await account();
  const other = await login(person.address);
  expect(other.sid).not.toBe(person.sid);
  expect(person.expiresIn).toBe(600);
  expect(person.refreshToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(
    await db.client.session.count({ where: { userId: person.userId } }),
  ).toBe(2);
  const stored = await db.client.refreshToken.findFirstOrThrow({
    where: { sessionId: person.sid },
  });
  expect(Buffer.from(stored.tokenHash)).toEqual(
    refreshDigest(person.refreshToken),
  );
  expect((await me(person.accessToken).expect(200)).body.data).toMatchObject({
    id: person.userId,
    email: person.address,
    status: "active",
  });
  await me(person.accessToken).query({ userId: randomUUID() }).expect(422);
  const foreign = await account();
  const mismatched = await new SignJWT({
    ...decodeJwt(person.accessToken),
    sub: foreign.userId,
  })
    .setProtectedHeader({
      alg: "RS256",
      kid: keys.env.EYVO_AUTH_ACTIVE_KID,
      typ: "eyvo-at+jwt",
    })
    .sign(keys.privateKey);
  await me(mismatched).expect(401);
  await db.client.user.update({
    where: { id: person.userId },
    data: { status: "disabled" },
  });
  await me(person.accessToken).expect(401);
  await refresh(other.refreshToken).expect(401);
  await me(foreign.accessToken).expect(200);
});

test("T11/T12 rotation preserves expiry; reuse commits session and audit revocation", async () => {
  const person = await account();
  const independent = await login(person.address);
  const { body } = await refresh(person.refreshToken).expect(200);
  expect(body.data.refreshExpiresAt).toBe(person.refreshExpiresAt);
  expect(decodeJwt(body.data.accessToken).sid).toBe(person.sid);
  const records = await db.client.refreshToken.findMany({
    where: { sessionId: person.sid },
  });
  expect(records).toHaveLength(2);
  const original = records.find((token) =>
    Buffer.from(token.tokenHash).equals(refreshDigest(person.refreshToken)),
  );
  const successor = records.find((token) =>
    Buffer.from(token.tokenHash).equals(refreshDigest(body.data.refreshToken)),
  );
  expect(original).toMatchObject({ usedAt: new Date(time), revokedAt: null });
  expect(successor).toMatchObject({
    usedAt: null,
    revokedAt: null,
    expiresAt: new Date(person.refreshExpiresAt),
  });
  const replay = await refresh(person.refreshToken).expect(401);
  expect(replay.body.code).toBe("INVALID_REFRESH_TOKEN");
  const session = await db.client.session.findUniqueOrThrow({
    where: { id: person.sid },
  });
  expect(session.revokedAt).not.toBeNull();
  expect(
    await db.client.securityEvent.count({
      where: {
        sessionId: person.sid,
        actorId: person.userId,
        eventType: "refresh.reused",
        requestId: replay.body.requestId,
      },
    }),
  ).toBe(1);
  await me(body.data.accessToken).expect(401);
  await refresh(body.data.refreshToken).expect(401);
  await me(independent.accessToken).expect(200);
});

test("T13 simultaneous renewals on one and on separate pools leave the family closed", async () => {
  for (const secondClient of [api, otherApi]) {
    const person = await account();
    const replies = await Promise.all([
      refresh(person.refreshToken),
      refresh(person.refreshToken, secondClient),
    ]);
    expect(replies.map((reply) => reply.status).sort()).toEqual([200, 401]);
    const winner = replies.find((reply) => reply.status === 200);
    await me(winner?.body.data.accessToken).expect(401);
    await refresh(winner?.body.data.refreshToken).expect(401);
    expect(
      await db.client.securityEvent.count({
        where: { sessionId: person.sid, eventType: "refresh.reused" },
      }),
    ).toBe(1);
  }
});

test("T14 successor insertion failure rolls back token consumption", async () => {
  const person = await account();
  await db.client.$executeRaw`
    CREATE FUNCTION test_reject_refresh() RETURNS trigger LANGUAGE plpgsql
    AS $$ BEGIN RAISE EXCEPTION 'SYNTHETIC_DB_EXCEPTION'; END; $$
  `;
  try {
    await db.client
      .$executeRaw`CREATE TRIGGER test_reject_refresh BEFORE INSERT ON refresh_tokens FOR EACH ROW EXECUTE FUNCTION test_reject_refresh()`;
    const response = await refresh(person.refreshToken).expect(500);
    expect(response.body.code).toBe("INTERNAL_ERROR");
    expect(response.text + logs.join("")).not.toContain(
      "SYNTHETIC_DB_EXCEPTION",
    );
    const current = await db.client.refreshToken.findFirstOrThrow({
      where: { sessionId: person.sid },
    });
    expect(current.usedAt).toBeNull();
  } finally {
    await db.client
      .$executeRaw`DROP TRIGGER IF EXISTS test_reject_refresh ON refresh_tokens`;
    await db.client.$executeRaw`DROP FUNCTION test_reject_refresh()`;
  }
  await refresh(person.refreshToken).expect(200);
});

test("T15 refresh works after access expiry but does not extend absolute lifetime", async () => {
  const person = await account();
  time += 600_000;
  await me(person.accessToken).expect(401);
  const rotated = await refresh(person.refreshToken).expect(200);
  time = Date.parse(person.refreshExpiresAt) - 5000;
  const late = await refresh(rotated.body.data.refreshToken).expect(200);
  expect(late.body.data.expiresIn).toBe(5);
  expect(decodeJwt(late.body.data.accessToken).exp).toBe(
    Date.parse(person.refreshExpiresAt) / 1000,
  );
  time += 5000;
  await refresh(late.body.data.refreshToken).expect(401);
  await me(late.body.data.accessToken).expect(401);
  const current = await login(person.address);
  const listing = await sessions(current.accessToken).expect(200);
  expect(listing.body.data.map((item: { id: string }) => item.id)).toEqual([
    current.sid,
  ]);
});

test("T16 logout is immediate even when it races a refresh", async () => {
  const person = await account();
  const reply = await logout(person.accessToken).expect(204);
  expect(reply.text).toBe("");
  await logout(person.accessToken).expect(401);
  await refresh(person.refreshToken).expect(401);
  const other = await login(person.address);
  const [ended, renewed] = await Promise.all([
    logout(other.accessToken),
    refresh(other.refreshToken, otherApi),
  ]);
  expect(ended.status).toBe(204);
  expect([200, 401]).toContain(renewed.status);
  await me(other.accessToken).expect(401);
  if (renewed.status === 200) {
    await me(renewed.body.data.accessToken).expect(401);
    await refresh(renewed.body.data.refreshToken).expect(401);
  }
  expect(
    await db.client.securityEvent.count({
      where: { sessionId: other.sid, eventType: "session.logout" },
    }),
  ).toBe(1);
});

test("T17/T18 scoped pagination with equal timestamps and idempotent remote revocation", async () => {
  const first = await account();
  const second = await login(first.address);
  const third = await login(first.address);
  const stranger = await account();
  const ids: string[] = [];
  const current: string[] = [];
  const page = await sessions(first.accessToken)
    .query({ limit: 1 })
    .expect(200);
  let cursor = page.body.meta.pagination.nextCursor;
  ids.push(page.body.data[0].id);
  if (page.body.data[0].current) current.push(page.body.data[0].id);
  await sessions(stranger.accessToken).query({ limit: 1, cursor }).expect(422);
  await sessions(first.accessToken)
    .query({ limit: 1, cursor: `A${String(cursor).slice(1)}` })
    .expect(422);
  for (let i = 0; i < 2; i++) {
    expect(cursor).toEqual(expect.any(String));
    const reply = await sessions(first.accessToken)
      .query({ limit: 1, cursor })
      .expect(200);
    ids.push(reply.body.data[0].id);
    if (reply.body.data[0].current) current.push(reply.body.data[0].id);
    cursor = reply.body.meta.pagination.nextCursor;
  }
  expect(cursor).toBeNull();
  expect(ids).toEqual([first.sid, second.sid, third.sid].sort().reverse());
  expect(current).toEqual([first.sid]);
  const foreign = await revoke(first.accessToken, stranger.sid).expect(404);
  const missing = await revoke(first.accessToken, randomUUID()).expect(404);
  expect(bodyWithoutId(foreign)).toEqual(bodyWithoutId(missing));
  await revoke(first.accessToken, second.sid).expect(204);
  await revoke(first.accessToken, second.sid).expect(204);
  await me(second.accessToken).expect(401);
  await me(stranger.accessToken).expect(200);
  expect(
    await db.client.securityEvent.count({
      where: { sessionId: second.sid, eventType: "session.revoked" },
    }),
  ).toBe(1);
  const live = await sessions(first.accessToken).expect(200);
  expect(live.body.data.map((item: { id: string }) => item.id)).not.toContain(
    second.sid,
  );
});

test("T19 HTTP 429 uses Retry-After and ignores X-Forwarded-For", async () => {
  const limited = await client(db, { ...env, EYVO_AUTH_LOGIN_IP_LIMIT: "1" });
  const attempt = (address: string) =>
    limited
      .post(`${root}/auth/login`)
      .set("X-Forwarded-For", address)
      .send({ email: email(), password });
  await attempt("192.0.2.1").expect(401);
  const denied = await attempt("192.0.2.2").expect(429);
  expect(denied.headers["retry-after"]).toBe("900");
  expect(denied.body.code).toBe("RATE_LIMITED");
  time += 900_000;
  await attempt("192.0.2.3").expect(401);
});
