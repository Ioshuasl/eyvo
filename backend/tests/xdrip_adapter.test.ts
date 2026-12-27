import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import { credentialSecrets } from "../src/packages/glucose/adapters/credential_secrets.js";
import { adaptEntries } from "../src/packages/glucose/adapters/xdrip/xdrip_entry_adapter.js";
import {
  calibrationEntry,
  meterEntry,
  sgvEntry,
} from "./fixtures/xdrip_entries.js";

const instant = Date.parse("2026-12-22T11:55:00.123Z");

test("F3-T07/T08/T35: maps a documented xDrip entry without converting it", () => {
  expect(adaptEntries([sgvEntry(instant, 120, "FortyFiveUp")])).toEqual({
    measurements: [
      {
        externalId: `sgv:${instant}`,
        measuredAt: new Date(instant),
        value: "120",
        unit: "mg/dL",
        trend: "FortyFiveUp",
      },
    ],
    states: [],
    ignored: 0,
    rejected: 0,
  });
});

test("F3-T18: keeps extreme values and separates sensor error markers", () => {
  const adapted = adaptEntries(
    [39, 400, 1500, 38, 5, 0].map((sgv, index) =>
      sgvEntry(instant + index, sgv),
    ),
  );
  expect(adapted.measurements.map((entry) => entry.value)).toEqual([
    "39",
    "400",
    "1500",
  ]);
  expect(adapted.states.map((state) => state.code)).toEqual([38, 5, 0]);
  expect(adapted.rejected).toBe(0);
});

test("F3-T06/T44: counts other types and unreadable entries without inventing data", () => {
  const good = sgvEntry(instant);
  const adapted = adaptEntries([
    good,
    meterEntry(instant),
    calibrationEntry(instant),
    null,
    "sgv",
    [],
    { ...good, date: String(instant) },
    { ...good, date: undefined },
    { ...good, sgv: 120.5 },
    { ...good, sgv: -1 },
    { ...good, sgv: 100_000_000 },
    { ...good, date: -1e15 },
  ]);
  expect(adapted.measurements).toHaveLength(1);
  expect(adapted.ignored).toBe(2);
  expect(adapted.rejected).toBe(9);
});

test("normalizes only known trend names", () => {
  const trends = ["NOT COMPUTABLE", "Flat", "<script>", ""].map(
    (direction) =>
      adaptEntries([sgvEntry(instant, 100, direction)]).measurements[0]?.trend,
  );
  expect(trends).toEqual(["NOT_COMPUTABLE", "Flat", null, null]);
});

test("accepts the SHA-1 header xDrip computes and stores only its SHA-256", () => {
  const { secret, tokenHash } = credentialSecrets.issue();
  const header = createHash("sha1").update(secret).digest("hex");
  expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(credentialSecrets.digest(header)).toEqual(tokenHash);
  expect(credentialSecrets.digest(header.toUpperCase())).toEqual(tokenHash);
  expect(credentialSecrets.digest(secret)).toBeNull();
  expect(credentialSecrets.digest("")).toBeNull();
});

test("F3.1-T02/T03/T04: keeps special codes as received, without a meaning", () => {
  const adapted = adaptEntries([
    { ...sgvEntry(instant, 38), device: "xDrip-GluPro G7\u0000\n" },
    { ...sgvEntry(instant + 1, 12), device: 7 },
    { ...sgvEntry(instant + 2, 0), device: "x".repeat(500) },
  ]);
  expect(adapted.measurements).toEqual([]);
  expect(adapted.states[0]).toEqual({
    externalId: `sgv:${instant}`,
    measuredAt: new Date(instant),
    code: 38,
    classification: "ambiguous",
    device: "xDrip-GluPro G7",
    trend: "Flat",
  });
  expect(
    adapted.states.slice(1).map((state) => [state.code, state.classification]),
  ).toEqual([
    [12, "undetermined"],
    [0, "undetermined"],
  ]);
  expect(adapted.states[1]?.device).toBeNull();
  expect(adapted.states[2]?.device).toHaveLength(128);
});
