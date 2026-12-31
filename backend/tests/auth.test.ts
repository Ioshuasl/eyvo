import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { SignJWT } from "jose";
import { expect, test } from "vitest";
import {
  AuthRateLimit,
  readAuthLimits,
} from "../src/packages/auth/adapters/auth_rate_limit.js";
import { readAccessTokenKeys } from "../src/packages/auth/adapters/access_token_keys.js";
import { JwtAccessTokens } from "../src/packages/auth/adapters/jwt_access_tokens.js";
import { ArgonPasswordHasher } from "../src/packages/auth/adapters/argon_password_hasher.js";
import { SignedSessionCursor } from "../src/packages/auth/adapters/signed_session_cursor.js";
import { start } from "../src/server.js";
import { ephemeralKeys } from "./fixtures/ephemeral_keys.mjs";

test("T09 access verification requires the configured key and claims", async () => {
  const { env, privateKey } = ephemeralKeys();
  const verifier = new JwtAccessTokens(readAccessTokenKeys(env));
  const userId = randomUUID();
  const sessionId = randomUUID();
  const now = new Date("2026-12-13T12:00:00.000Z");
  const seconds = now.getTime() / 1000;
  const claims = {
    sub: userId,
    sid: sessionId,
    iss: env.EYVO_AUTH_ISSUER,
    aud: env.EYVO_AUTH_AUDIENCE,
    iat: seconds,
    exp: seconds + 600,
  };
  const header = {
    alg: "RS256",
    kid: env.EYVO_AUTH_ACTIVE_KID,
    typ: "eyvo-at+jwt",
  };
  const signed = await verifier.issue(
    { userId, sessionId },
    now,
    new Date(now.getTime() + 10_000),
  );
  expect(signed.expiresIn).toBe(10);
  expect(await verifier.verify(signed.accessToken, now)).toEqual({
    subject: { userId, sessionId },
    expiresAt: new Date(now.getTime() + 10_000),
  });
  expect(
    await verifier.verify(signed.accessToken, new Date(now.getTime() + 10_000)),
  ).toBeNull();
  for (const invalid of [
    { iss: "other" },
    { aud: "other" },
    { sub: "invalid" },
    { sid: "invalid" },
    { exp: seconds },
    { exp: seconds + 601 },
    { iat: seconds + 1 },
    { nbf: seconds + 1 },
    { nbf: seconds + 600 },
    { iat: undefined },
    { exp: undefined },
    { sid: undefined },
    { sub: undefined },
  ]) {
    const token = await new SignJWT({ ...claims, ...invalid })
      .setProtectedHeader(header)
      .sign(privateKey);
    expect(await verifier.verify(token, now)).toBeNull();
  }
  for (const invalid of [
    { kid: "unknown" },
    { typ: "JWT" },
    { alg: "PS256" },
  ]) {
    const token = await new SignJWT(claims)
      .setProtectedHeader({ ...header, ...invalid })
      .sign(privateKey);
    expect(await verifier.verify(token, now)).toBeNull();
  }
  const wrongKey = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  }).privateKey;
  const wrongSignature = await new SignJWT(claims)
    .setProtectedHeader(header)
    .sign(wrongKey);
  expect(await verifier.verify(wrongSignature, now)).toBeNull();
});

test("T18 signed session cursor binds titular, limit, position and expiration", () => {
  const cursors = new SignedSessionCursor(randomBytes(32));
  const now = new Date("2026-12-13T12:00:00.000Z");
  const owner = randomUUID();
  const position = { id: randomUUID(), createdAt: now };
  const cursor = cursors.encode(position, owner, 25, now);
  expect(cursors.decode(cursor, owner, 25, now)).toEqual(position);
  expect(cursors.decode(cursor, randomUUID(), 25, now)).toBeNull();
  expect(cursors.decode(cursor, owner, 20, now)).toBeNull();
  expect(cursors.decode(`A${cursor.slice(1)}`, owner, 25, now)).toBeNull();
  expect(
    cursors.decode(cursor, owner, 25, new Date(now.getTime() + 900_000)),
  ).toBeNull();
});

test("T19 limits charge independent buckets and release after their own windows", () => {
  let time = 0;
  const limits = new AuthRateLimit(
    readAuthLimits({
      EYVO_AUTH_LOGIN_IP_LIMIT: "2",
      EYVO_AUTH_LOGIN_ACCOUNT_LIMIT: "1",
      EYVO_AUTH_REGISTER_IP_LIMIT: "1",
      EYVO_AUTH_REFRESH_IP_LIMIT: "1",
    }),
    randomBytes(32),
    () => new Date(time),
  );
  expect(limits.consumeIp("login", "127.0.0.1")).toBe(0);
  expect(limits.consumeIp("login", "127.0.0.1")).toBe(0);
  expect(limits.consumeIp("login", "127.0.0.1")).toBe(900);
  expect(limits.consumeIp("login", "127.0.0.2")).toBe(0);
  expect(limits.consumeAccount(" Account@example.invalid ")).toBe(0);
  expect(limits.consumeAccount("account@example.invalid")).toBe(900);
  expect(limits.consumeAccount("other@example.invalid")).toBe(0);
  expect(limits.consumeIp("register", "127.0.0.1")).toBe(0);
  expect(limits.consumeIp("refresh", "127.0.0.1")).toBe(0);
  expect(limits.consumeIp("refresh", "127.0.0.1")).toBe(60);
  time += 60_000;
  expect(limits.consumeIp("refresh", "127.0.0.1")).toBe(0);
  expect(limits.consumeIp("register", "127.0.0.1")).toBe(840);
  time += 840_000;
  expect(limits.consumeIp("login", "127.0.0.1")).toBe(0);
  expect(limits.consumeAccount("account@example.invalid")).toBe(0);
});

test("T03 Argon2id V19 uses independent salts and the configured cost", async () => {
  const passwords = await ArgonPasswordHasher.create();
  const start = performance.now();
  const first = await passwords.hash(" senha sintética longa ");
  const elapsed = performance.now() - start;
  console.info(
    `Argon2id m=19456,t=2,p=1: ${elapsed.toFixed(1)} ms (amostra local)`,
  );
  const second = await passwords.hash(" senha sintética longa ");
  expect(first).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  expect(second).not.toBe(first);
  expect(await passwords.verify(" senha sintética longa ", first)).toBe(true);
  expect(await passwords.verify("senha sintética longa", first)).toBe(false);
  expect(await passwords.verify(" senha sintética longa ", null)).toBe(false);
});

test("T22 invalid JWT keys and rate configuration prevent startup", async () => {
  const config = {
    ...ephemeralKeys().env,
    NODE_ENV: "test",
    PORT: "0",
    DATABASE_URL: "postgresql://localhost/synthetic",
  };
  for (const [field, value] of [
    ["EYVO_AUTH_PRIVATE_KEY", undefined],
    ["EYVO_AUTH_PRIVATE_KEY", "invalid"],
    ["EYVO_AUTH_ACTIVE_KID", "wrong-kid"],
    ["EYVO_AUTH_PUBLIC_KEYS", "{}"],
    ["EYVO_AUTH_PUBLIC_KEYS", ephemeralKeys().env.EYVO_AUTH_PUBLIC_KEYS],
    ["EYVO_AUTH_ISSUER", ""],
    ["EYVO_AUTH_AUDIENCE", ""],
    ["EYVO_AUTH_LOGIN_ACCOUNT_LIMIT", "0"],
  ]) {
    await expect(start({ ...config, [String(field)]: value })).rejects.toThrow(
      String(field),
    );
  }
});
