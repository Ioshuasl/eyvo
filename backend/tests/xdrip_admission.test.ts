import { createHash } from "node:crypto";
import { expect, test, vi } from "vitest";
import { credentialSecrets } from "../src/packages/glucose/adapters/credential_secrets.js";
import {
  KNOWN_MAX,
  XdripAdmission,
} from "../src/packages/glucose/adapters/xdrip/xdrip_admission.js";
import { xdripAuthentication } from "../src/packages/glucose/adapters/xdrip/xdrip_authentication.js";
import type { DeviceIdentity } from "../src/packages/glucose/ports/glucose_credential.js";
import { FixedWindowLimit } from "../src/shared/utils/fixed_window_limit.js";

const headerOf = (name: string) =>
  createHash("sha1").update(name).digest("hex");
const limits = { requests: 3, failures: 3, probes: 2, unknown: 100 };

function harness(overrides: Partial<typeof limits> = {}) {
  let time = 0;
  const valid = new Set<string>();
  const lookup = vi.fn(
    async (header: string): Promise<DeviceIdentity | null> =>
      valid.has(header)
        ? { ownerId: "o", sourceId: header, credentialId: "c" }
        : null,
  );
  const handler = xdripAuthentication(
    lookup,
    credentialSecrets,
    { ...limits, ...overrides },
    () => new Date(time),
  );
  return {
    lookup,
    valid,
    advance: (ms: number) => void (time += ms),
    /** The HTTP status the middleware would produce. */
    async call(header: string, forwarded = ""): Promise<number> {
      try {
        await handler(
          {
            socket: { remoteAddress: "10.0.0.1" },
            get: (name: string) =>
              name === "api-secret" ? header : forwarded || undefined,
          } as never,
          { locals: {} } as never,
          () => undefined,
        );
        return 200;
      } catch (error) {
        return (error as { status: number }).status;
      }
    },
  };
}

test("F3.1-T24: a header without the protocol's shape never reaches the database", async () => {
  const api = harness();
  for (const header of ["", "x", "Bearer a.b.c", `${headerOf("a")}0`]) {
    for (let i = 0; i < 5; i++) expect(await api.call(header)).toBe(401);
  }
  expect(api.lookup).not.toHaveBeenCalled();
});

test("F3.1-T25/T28: refuses before the database, whatever the forwarded headers say", async () => {
  const api = harness();
  const statuses = [];
  for (let i = 0; i < 20; i++) {
    statuses.push(await api.call(headerOf(`guess ${i}`), `198.51.100.${i}`));
  }
  expect(statuses.slice(0, 3)).toEqual([401, 401, 401]);
  expect(new Set(statuses.slice(3))).toEqual(new Set([429]));
  // The failure budget plus the probes: 3 + 2.
  expect(api.lookup).toHaveBeenCalledTimes(5);
});

test("F3.1-T27/T29: failures of others do not lock out a recognized credential, and revocation holds", async () => {
  const api = harness({ requests: 100 });
  const known = headerOf("phone");
  api.valid.add(known);
  expect(await api.call(known)).toBe(200);
  for (let i = 0; i < 20; i++) await api.call(headerOf(`guess ${i}`));
  expect(await api.call(known)).toBe(200);
  api.valid.delete(known);
  // Still checked in the database: no authorization is cached.
  expect(await api.call(known)).toBe(401);
  expect(await api.call(known)).toBe(429);
});

test("F3.1-T27: a valid credential never seen still passes while probes remain", async () => {
  const api = harness();
  for (let i = 0; i < 3; i++) await api.call(headerOf(`guess ${i}`));
  const fresh = headerOf("new phone");
  api.valid.add(fresh);
  expect(await api.call(fresh)).toBe(200);
  expect(await api.call(headerOf("other guess"))).toBe(429);
});

test("F3.1-T26: the source limit refuses a recognized credential without a lookup", async () => {
  const api = harness();
  const known = headerOf("phone");
  api.valid.add(known);
  for (let i = 0; i < 3; i++) expect(await api.call(known)).toBe(200);
  expect(await api.call(known)).toBe(429);
  expect(api.lookup).toHaveBeenCalledTimes(3);
});

test("F3.1-T30: windows expire", async () => {
  const api = harness();
  for (let i = 0; i < 10; i++) await api.call(headerOf(`guess ${i}`));
  expect(await api.call(headerOf("later"))).toBe(429);
  api.advance(15 * 60_000);
  expect(await api.call(headerOf("later"))).toBe(401);
});

test("the global cap bounds lookups of unrecognized digests", async () => {
  const api = harness({ failures: 100, unknown: 4 });
  for (let i = 0; i < 10; i++) await api.call(headerOf(`guess ${i}`));
  expect(api.lookup).toHaveBeenCalledTimes(4);
  api.advance(60_000);
  expect(await api.call(headerOf("later"))).toBe(401);
});

test("successful and broken lookups do not spend the failure budget", async () => {
  const api = harness({ failures: 1, requests: 100 });
  for (let i = 0; i < 5; i++) {
    api.valid.add(headerOf(`phone ${i}`));
    expect(await api.call(headerOf(`phone ${i}`))).toBe(200);
  }
  api.lookup.mockRejectedValueOnce(Object.assign(new Error(), { status: 503 }));
  expect(await api.call(headerOf("guess"))).toBe(503);
  expect(await api.call(headerOf("guess"))).toBe(401);
});

test("F3.1-T31: the structures held in memory are bounded", () => {
  const admission = new XdripAdmission({
    requests: 10,
    failures: 10,
    probes: 10,
    unknown: 10_000_000,
  });
  for (let i = 0; i < KNOWN_MAX + 50; i++) {
    const attempt = admission.admit(`digest ${i}`, `address ${i}`, 0);
    if (attempt.status === "admitted") attempt.succeed(`source ${i}`);
  }
  expect(admission.knownSize).toBe(KNOWN_MAX);
});

test("a burst of a recognized credential does not pass the source limit", async () => {
  const api = harness();
  const known = headerOf("phone");
  api.valid.add(known);
  expect(await api.call(known)).toBe(200);
  const statuses = await Promise.all(
    Array.from({ length: 20 }, () => api.call(known)),
  );
  expect(statuses.filter((status) => status === 200)).toHaveLength(2);
  expect(api.lookup).toHaveBeenCalledTimes(3);
});

test("a late refund does not touch a newer window", () => {
  const limit = new FixedWindowLimit(1, 1000);
  expect(limit.consume("a", 0)).toBe(0);
  expect(limit.consume("a", 1000)).toBe(0);
  limit.refund("a", 0);
  expect(limit.consume("a", 1001)).toBeGreaterThan(0);
  limit.refund("a", 1000);
  expect(limit.consume("a", 1002)).toBe(0);
});
