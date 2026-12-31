import { randomBytes } from "node:crypto";
import { expect, test, vi } from "vitest";
import { SignedFoodCursor } from "../src/packages/nutrition/adapters/signed_food_cursor.js";
import {
  canonicalDecimal,
  formatDecimal,
  parseDecimal,
  roundHalfUp,
} from "../src/packages/nutrition/models/decimal.js";
import {
  type FoodDetails,
  normalizeSearch,
  proportionalFood,
} from "../src/packages/nutrition/models/food.js";
import { foodIndexSchema } from "../src/packages/nutrition/schemas/food_index_schema.js";
import { foodShowSchema } from "../src/packages/nutrition/schemas/food_show_schema.js";
import { FoodIndexService } from "../src/packages/nutrition/services/food_index_service.js";
import { FoodShowService } from "../src/packages/nutrition/services/food_show_service.js";

const source = {
  id: "00000000-0000-4000-8000-0000000000aa",
  name: "Fonte sintética",
  version: "1",
  reference: "Referência sintética",
};
const measureId = "00000000-0000-4000-8000-0000000000bb";

function food(amounts: (string | null)[]): FoodDetails {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    name: "Alimento sintético",
    category: null,
    externalCode: "SYN-1",
    source,
    nutrients: amounts.map((amountPer100Grams, index) => ({
      code: `nutrient_${index}`,
      name: "Nutriente sintético",
      unit: "g",
      amountPer100Grams,
    })),
    measures: [
      {
        id: measureId,
        kind: "household",
        label: "colher sintética",
        weightGrams: "12.345",
        evidence: "Evidência sintética",
        source,
      },
    ],
  };
}

function amounts(values: (string | null)[], weightGrams: string) {
  return proportionalFood(food(values), {
    kind: "weight",
    weightGrams,
  })?.nutrients.map((nutrient) => nutrient.amount);
}

test("keeps decimals exact and in canonical text", () => {
  for (const [sent, kept] of [
    ["0", "0"],
    ["0.0000", "0"],
    ["100.0000", "100"],
    ["100", "100"],
    ["0.0001", "0.0001"],
    ["2.5000", "2.5"],
    ["99999999.9999", "99999999.9999"],
  ] as const) {
    expect(canonicalDecimal(sent)).toBe(kept);
  }
  for (const [value, rounded] of [
    ["0.00005", "0.0001"],
    ["0.000049999", "0"],
    ["1.23455", "1.2346"],
    ["1.23454999", "1.2345"],
    ["9.99995", "10"],
    ["1.5", "1.5"],
  ] as const) {
    expect(formatDecimal(roundHalfUp(parseDecimal(value), 4))).toBe(rounded);
  }
});

test("scales by weight with one rounding and keeps unknown apart from zero", () => {
  expect(amounts(["12.3456", "0", null], "33.333")).toEqual([
    "4.1152",
    "0",
    null,
  ]);
  expect(amounts(["0.0001"], "50")).toEqual(["0.0001"]);
  expect(amounts(["0.0001"], "49.999")).toEqual(["0"]);
  expect(amounts(["0.1"], "200")).toEqual(["0.2"]);
  expect(amounts(["99999999.9999"], "99999.999")).toEqual(["99999998999.9"]);
});

test("scales by a measure without rounding its weight first", () => {
  const result = proportionalFood(food(["12.3456", null]), {
    kind: "measure",
    measureId,
    quantity: "2.5",
  });
  expect(result).toEqual({
    weightGrams: "30.8625",
    measureId,
    quantity: "2.5",
    decimalPlaces: 4,
    rounding: "half_up",
    nutrients: [
      { code: "nutrient_0", unit: "g", amount: "3.8102" },
      { code: "nutrient_1", unit: "g", amount: null },
    ],
  });
  expect(
    proportionalFood(food([]), {
      kind: "measure",
      measureId: source.id,
      quantity: "1",
    }),
  ).toBeNull();
});

test("validates and canonicalizes the portion", () => {
  expect(foodShowSchema.parse({})).toBeNull();
  expect(foodShowSchema.parse({ weightGrams: "150.500" })).toEqual({
    kind: "weight",
    weightGrams: "150.5",
  });
  expect(foodShowSchema.parse({ measureId })).toEqual({
    kind: "measure",
    measureId,
    quantity: "1",
  });
  for (const input of [
    { weightGrams: "0" },
    { weightGrams: "0.000" },
    { weightGrams: "-1" },
    { weightGrams: "1.0001" },
    { weightGrams: "100000" },
    { weightGrams: "1e2" },
    { weightGrams: 100 },
    { weightGrams: "1", measureId },
    { weightGrams: "1", quantity: "2" },
    { quantity: "2" },
    { measureId, quantity: "0" },
    { measureId, quantity: "10000" },
    { ownerId: measureId },
  ]) {
    expect(foodShowSchema.safeParse(input).success, JSON.stringify(input)).toBe(
      false,
    );
  }
});

test("normalizes the search and bounds the listing", () => {
  expect(normalizeSearch("  Pão   de AÇÚCAR ")).toBe("pao de acucar");
  expect(foodIndexSchema.parse({ q: " AÇ " })).toEqual({ q: "ac", limit: 25 });
  for (const input of [
    { q: "a" },
    { q: "   " },
    { q: "x".repeat(81) },
    { q: "ab\0" },
    { q: "ab\uD800" },
    { category: "Invalid" },
    { sourceId: "abc" },
    { limit: "0" },
    { limit: "101" },
    { cursor: "" },
    { userId: measureId },
  ]) {
    expect(
      foodIndexSchema.safeParse(input).success,
      JSON.stringify(input),
    ).toBe(false);
  }
});

const scope = {
  userId: "00000000-0000-4000-8000-0000000000cc",
  limit: 1,
  search: "sintetico",
  category: null,
  sourceId: null,
};

test("binds the cursor to its user, filters, lifetime and process", () => {
  const cursors = new SignedFoodCursor(randomBytes(32));
  const now = new Date("2026-12-31T12:00:00.000Z");
  const id = food([]).id;
  const cursor = cursors.encode(id, scope, now);
  const almost = new Date(now.getTime() + 15 * 60 * 1000 - 1);
  expect(cursors.decode(cursor, scope, almost)).toBe(id);
  expect(
    cursors.decode(cursor, scope, new Date(almost.getTime() + 1)),
  ).toBeNull();
  for (const changes of [
    { userId: source.id },
    { limit: 2 },
    { search: null },
    { category: "fruit_test" },
    { sourceId: source.id },
  ]) {
    expect(cursors.decode(cursor, { ...scope, ...changes }, now)).toBeNull();
  }
  expect(cursors.decode("x.y", scope, now)).toBeNull();
  expect(cursors.decode(`A${cursor}`, scope, now)).toBeNull();
  expect(
    new SignedFoodCursor(randomBytes(32)).decode(cursor, scope, now),
  ).toBeNull();
});

test("reads one extra food to page and does not read with a bad cursor", async () => {
  const first = food([]);
  const second = { ...first, id: source.id };
  const index = vi.fn(async () => [first, second]);
  const service = new FoodIndexService(
    index,
    new SignedFoodCursor(randomBytes(32)),
    () => new Date("2026-12-31T12:00:00.000Z"),
  );
  const page = await service.execute(scope);
  expect(page?.items).toEqual([first]);
  expect(index).toHaveBeenLastCalledWith(scope, 2, null);
  await service.execute(scope, page?.nextCursor ?? "");
  expect(index).toHaveBeenLastCalledWith(scope, 2, first.id);
  expect(await service.execute(scope, "x.y")).toBeNull();
  expect(index).toHaveBeenCalledTimes(2);
  index.mockResolvedValueOnce([first]);
  expect((await service.execute(scope))?.nextCursor).toBeNull();
});

test("tells a missing food from a foreign measure", async () => {
  const missing = new FoodShowService(async () => null);
  expect(await missing.execute(source.id, null)).toEqual({
    status: "not_found",
  });
  const service = new FoodShowService(async () => food(["1"]));
  expect(
    await service.execute(source.id, {
      kind: "measure",
      measureId: source.id,
      quantity: "1",
    }),
  ).toEqual({ status: "unknown_measure" });
  expect(await service.execute(source.id, null)).toMatchObject({
    status: "found",
    food: { baseWeightGrams: "100", proportional: null },
  });
});
