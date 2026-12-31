import { randomBytes, randomUUID } from "node:crypto";
import { describe, expect, test, vi } from "vitest";
import { SignedInsulinCursor } from "../src/packages/insulin/adapters/signed_insulin_cursor.js";
import {
  administrationDigest,
  canonicalDecimal,
  presentAdministration,
  type InsulinAdministration,
} from "../src/packages/insulin/models/insulin_administration.js";
import type { CursorScope } from "../src/packages/insulin/ports/insulin_page.js";
import type {
  IdempotencyRecord,
  InsulinWork,
} from "../src/packages/insulin/ports/insulin_write.js";
import {
  insulinCreateKeySchema,
  insulinCreateSchema,
} from "../src/packages/insulin/schemas/insulin_create_schema.js";
import { insulinIndexSchema } from "../src/packages/insulin/schemas/insulin_index_schema.js";
import { InsulinCreateService } from "../src/packages/insulin/services/insulin_create_service.js";
import { InsulinIndexService } from "../src/packages/insulin/services/insulin_index_service.js";

const now = new Date("2026-12-31T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;

function body(changes: Record<string, unknown> = {}) {
  return {
    externalId: "00000000-0000-4000-8000-000000000001",
    administeredAt: "2026-12-31T11:00:00.000Z",
    insulinType: "rapid_acting",
    dose: "1.25",
    unit: "U",
    method: "pen",
    ...changes,
  };
}

const entry = (changes: Record<string, unknown> = {}) =>
  insulinCreateSchema.parse(body(changes));

describe("create schema", () => {
  test("normalizes optional fields and the identifier", () => {
    const parsed = entry({
      externalId: "ABCDEF00-0000-4000-8000-00000000000A",
    });
    expect(parsed).toMatchObject({
      externalId: "abcdef00-0000-4000-8000-00000000000a",
      administeredAt: new Date("2026-12-31T11:00:00.000Z"),
      route: null,
      notes: null,
    });
    expect(entry({ route: null, notes: null })).toMatchObject({
      route: null,
      notes: null,
    });
    expect(entry({ route: "subcutaneous", notes: " texto " })).toMatchObject({
      route: "subcutaneous",
      notes: " texto ",
    });
    expect(entry({ notes: "😀".repeat(500) }).notes).toHaveLength(1000);
  });

  test("keeps the decimal exact and canonical", () => {
    for (const [sent, kept] of [
      ["0.0001", "0.0001"],
      ["99999999.9999", "99999999.9999"],
      ["1.5000", "1.5"],
      ["10", "10"],
      ["100", "100"],
      ["100.00", "100"],
      ["100.0100", "100.01"],
    ] as const) {
      expect(entry({ dose: sent }).dose).toBe(kept);
      expect(canonicalDecimal(sent)).toBe(kept);
    }
  });

  test("rejects structurally invalid content", () => {
    const invalid: Record<string, unknown>[] = [
      ...[
        1.25,
        "0",
        "0.0000",
        "-1",
        "+1",
        "01",
        ".5",
        "5.",
        "1,5",
        "1e3",
        "NaN",
        "Infinity",
        " 1",
        "1.00001",
        "100000000",
      ].map((dose) => ({ dose })),
      { unit: "u" },
      { unit: "mg" },
      { insulinType: "unknown" },
      { method: "inhaler" },
      { route: "oral" },
      ...[
        "2026-12-31",
        "2026-12-31T11:00:00",
        "2026-12-31T08:00:00-03:00",
        "2026-12-31T11:00:00.0001Z",
        "2026-02-30T11:00:00Z",
        "1899-12-31T23:59:59Z",
      ].map((administeredAt) => ({ administeredAt })),
      { externalId: "not-a-uuid" },
      { notes: "" },
      { notes: "x".repeat(501) },
      { notes: "a\0b" },
      { notes: "\ud800" },
      { ownerId: randomUUID() },
      { actorId: randomUUID() },
      { id: randomUUID() },
      { createdAt: now.toISOString() },
    ];
    for (const change of invalid) {
      expect(
        insulinCreateSchema.safeParse(body(change)).success,
        JSON.stringify(change),
      ).toBe(false);
    }
    for (const field of Object.keys(body())) {
      expect(
        insulinCreateSchema.safeParse(body({ [field]: undefined })).success,
        field,
      ).toBe(false);
    }
  });

  test("validates the idempotency key and the history filters", () => {
    for (const [key, valid] of [
      ["abcd1234", true],
      ["x".repeat(128), true],
      ["short", false],
      ["x".repeat(129), false],
      ["with space", false],
    ] as const) {
      expect(
        insulinCreateKeySchema.safeParse({ "Idempotency-Key": key }).success,
        key,
      ).toBe(valid);
    }
    expect(insulinIndexSchema.parse({})).toEqual({ limit: 25 });
    expect(insulinIndexSchema.parse({ limit: "100" }).limit).toBe(100);
    for (const query of [
      { limit: "0" },
      { limit: "101" },
      { limit: "1.5" },
      { limit: ["1", "2"] },
      { cursor: "" },
      { from: "2026-12-31" },
      { from: now.toISOString(), to: now.toISOString() },
      { ownerId: randomUUID() },
    ]) {
      expect(
        insulinIndexSchema.safeParse(query).success,
        JSON.stringify(query),
      ).toBe(false);
    }
  });
});

test("the digest follows content, not spelling", () => {
  const digest = administrationDigest(entry({ dose: "2" }));
  expect(
    administrationDigest(
      entry({
        dose: "2.0",
        administeredAt: "2026-12-31T11:00:00Z",
        route: null,
      }),
    ),
  ).toEqual(digest);
  for (const change of [
    { externalId: randomUUID() },
    { administeredAt: "2026-12-31T11:00:00.001Z" },
    { insulinType: "long_acting" },
    { dose: "2.0001" },
    { method: "pump" },
    { route: "other" },
    { notes: "x" },
  ]) {
    expect(
      administrationDigest(entry({ dose: "2", ...change })),
      JSON.stringify(change),
    ).not.toEqual(digest);
  }
});

function memory() {
  const rows: (InsulinAdministration & { ownerId: string })[] = [];
  const keys = new Map<string, IdempotencyRecord>();
  const name = (scope: { ownerId: string; key: string }) =>
    `${scope.ownerId}/${scope.key}`;
  const work: InsulinWork = {
    lockOwner: async () => {},
    findKey: async (scope) => keys.get(name(scope)) ?? null,
    showAdministration: async (ownerId, id) => {
      const row = rows.find((r) => r.ownerId === ownerId && r.id === id);
      if (!row) throw new Error("missing");
      return row;
    },
    findAdministration: async (ownerId, externalId) =>
      rows.find((r) => r.ownerId === ownerId && r.externalId === externalId) ??
      null,
    createAdministration: async (input) => {
      const row = { ...input, id: randomUUID() };
      rows.push(row);
      return row;
    },
    saveKey: async (scope, record) => void keys.set(name(scope), record),
  };
  const clock = { time: now.getTime() };
  const service = new InsulinCreateService(
    (run) => run(work),
    () => new Date(clock.time),
  );
  return { rows, keys, service, clock };
}

test("create service replays, conflicts and renews expired keys", async () => {
  const { rows, keys, service, clock } = memory();
  const owner = randomUUID();
  const first = await service.execute(owner, "key-00001", entry());
  expect(first.status).toBe("stored");
  expect(await service.execute(owner, "key-00001", entry())).toEqual(first);
  expect(await service.execute(owner, "key-00002", entry())).toEqual(first);
  expect(
    await service.execute(owner, "key-00001", entry({ dose: "2" })),
  ).toEqual({ status: "key_reused" });
  expect(
    await service.execute(owner, "key-00003", entry({ dose: "2" })),
  ).toEqual({ status: "external_id_conflict" });
  expect(keys.has(`${owner}/key-00003`)).toBe(false);
  expect(rows).toHaveLength(1);

  const other = await service.execute(randomUUID(), "key-00001", entry());
  expect(other.status).toBe("stored");
  expect(rows).toHaveLength(2);

  clock.time += DAY;
  const renewed = await service.execute(
    owner,
    "key-00001",
    entry({ externalId: randomUUID() }),
  );
  expect(renewed.status).toBe("stored");
  expect(rows).toHaveLength(3);
  expect(keys.get(`${owner}/key-00001`)?.expiresAt).toEqual(
    new Date(clock.time + DAY),
  );
});

test("cursor is bound to its scope, secret and lifetime", () => {
  const cursors = new SignedInsulinCursor(randomBytes(32));
  const scope: CursorScope = {
    ownerId: randomUUID(),
    limit: 2,
    from: null,
    to: null,
  };
  const position = { id: randomUUID(), administeredAt: now };
  const cursor = cursors.encode(position, scope, now);
  const later = (ms: number) => new Date(now.getTime() + ms);
  expect(cursors.decode(cursor, scope, later(15 * 60 * 1000 - 1))).toEqual(
    position,
  );
  expect(cursors.decode(cursor, scope, later(15 * 60 * 1000))).toBeNull();
  for (const other of [
    { ...scope, ownerId: randomUUID() },
    { ...scope, limit: 3 },
    { ...scope, from: now },
    { ...scope, to: now },
  ]) {
    expect(cursors.decode(cursor, other, now)).toBeNull();
  }
  const tampered = `${cursor.startsWith("A") ? "B" : "A"}${cursor.slice(1)}`;
  expect(cursors.decode(tampered, scope, now)).toBeNull();
  expect(cursors.decode("x.y", scope, now)).toBeNull();
  expect(
    new SignedInsulinCursor(randomBytes(32)).decode(cursor, scope, now),
  ).toBeNull();
});

test("index service pages with one extra row and refuses a bad cursor", async () => {
  const rows: InsulinAdministration[] = [3, 2, 1].map((hour) => ({
    ...entry({ administeredAt: `2026-12-31T0${hour}:00:00Z` }),
    id: randomUUID(),
    createdAt: now,
  }));
  const index = vi.fn(async (_scope: CursorScope, take: number) =>
    rows.slice(0, take),
  );
  const service = new InsulinIndexService(
    index,
    new SignedInsulinCursor(randomBytes(32)),
    () => now,
  );
  const scope = { ownerId: randomUUID(), limit: 2, from: null, to: null };
  const page = await service.execute(scope);
  expect(page?.items).toEqual(rows.slice(0, 2).map(presentAdministration));
  expect(page?.nextCursor).toEqual(expect.any(String));
  expect(index).toHaveBeenLastCalledWith(scope, 3, null);
  await service.execute(scope, String(page?.nextCursor));
  expect(index).toHaveBeenLastCalledWith(scope, 3, {
    id: rows[1]?.id,
    administeredAt: rows[1]?.administeredAt,
  });
  expect(
    (await service.execute({ ...scope, limit: 3 }))?.nextCursor,
  ).toBeNull();
  index.mockClear();
  expect(await service.execute(scope, "invalid")).toBeNull();
  expect(index).not.toHaveBeenCalled();
});
