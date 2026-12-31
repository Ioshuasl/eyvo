import { randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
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
import request, { type Response } from "supertest";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { createApp } from "../../src/app.js";
import { composeApi } from "../../src/bootstrap/api.js";
import { apiDocument } from "../../src/bootstrap/openapi.js";
import { createDatabase } from "../../src/infra/database/database.js";
import { normalizeSearch } from "../../src/packages/nutrition/models/food.js";
import { ephemeralKeys } from "../fixtures/ephemeral_keys.mjs";
import { prismaMigration } from "../fixtures/migrate.js";

const route = "/api/v1/nutrition/foods";
const migration = "20270101000100_nutrition";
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
  await sql.query(
    `TRUNCATE nutrition_food_measures, nutrition_food_nutrients,
       nutrition_foods, nutrition_nutrients, nutrition_sources`,
  );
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

function index(person: Person, query: object = {}, target: Api = api) {
  return target
    .get(route)
    .set("Authorization", `Bearer ${person.token}`)
    .query(query);
}

function show(
  person: Person,
  id: string,
  query: object = {},
  target: Api = api,
) {
  return target
    .get(`${route}/${id}`)
    .set("Authorization", `Bearer ${person.token}`)
    .query(query);
}

async function insert(table: string, row: Record<string, unknown>) {
  const columns = Object.keys(row);
  const { rows } = await sql.query<{ id: string }>(
    `INSERT INTO ${table} (${columns.join(",")})
     VALUES (${columns.map((_, i) => `$${i + 1}`).join(",")}) RETURNING id`,
    Object.values(row),
  );
  return String(rows[0]?.id);
}

async function addSource(version = "1") {
  const row = {
    name: "Fonte sintética",
    version,
    reference: "Referência sintética",
  };
  return { id: await insert("nutrition_sources", row), ...row };
}

function foodRow(
  sourceId: string,
  name: string,
  changes: Record<string, unknown> = {},
) {
  return {
    source_id: sourceId,
    external_code: randomUUID(),
    name,
    search_name: normalizeSearch(name),
    status: "published",
    published_at: "2026-12-01T00:00:00Z",
    ...changes,
  };
}

function addFood(
  sourceId: string,
  name: string,
  changes: Record<string, unknown> = {},
) {
  return insert("nutrition_foods", foodRow(sourceId, name, changes));
}

function addNutrient(code: string, unit: string) {
  return insert("nutrition_nutrients", {
    code,
    name: `Nutriente ${code}`,
    unit,
  });
}

function addAmount(foodId: string, nutrientId: string, amount: string | null) {
  return insert("nutrition_food_nutrients", {
    food_id: foodId,
    nutrient_id: nutrientId,
    amount_per_100g: amount,
  });
}

function addMeasure(
  foodId: string,
  sourceId: string,
  label: string,
  kind: string,
  weight: string,
) {
  return insert("nutrition_food_measures", {
    food_id: foodId,
    source_id: sourceId,
    kind,
    label,
    weight_grams: weight,
    evidence: "Evidência sintética",
  });
}

/** One published food with every kind of amount and both kinds of measure. */
async function detailed() {
  const source = await addSource();
  const measureSource = await addSource("2");
  const externalCode = "SYN-DETAIL";
  const id = await addFood(source.id, "Alimento sintético", {
    external_code: externalCode,
    category: "fruit_test",
  });
  // Inserted out of order: the response orders by code.
  for (const [code, unit, amount] of [
    ["sodium_test", "mg", "0"],
    ["energy_test", "kcal", "99999999.9999"],
    ["fiber_test", "g", null],
    ["carbohydrate_test", "g", "12.3456"],
  ] as const) {
    await addAmount(id, await addNutrient(code, unit), amount);
  }
  const portion = await addMeasure(
    id,
    measureSource.id,
    "porção sintética",
    "portion",
    "50",
  );
  const spoon = await addMeasure(
    id,
    measureSource.id,
    "colher sintética",
    "household",
    "12.345",
  );
  return { id, externalCode, source, measureSource, spoon, portion };
}

test("returns details per 100 g with null, zero and full precision", async () => {
  const person = await account();
  const food = await detailed();
  const reply = await show(person, food.id).expect(200);
  const measure = {
    evidence: "Evidência sintética",
    source: food.measureSource,
  };
  const nutrient = (code: string, unit: string, amount: string | null) => ({
    code,
    name: `Nutriente ${code}`,
    unit,
    amountPer100Grams: amount,
  });
  expect(reply.body.data).toEqual({
    id: food.id,
    name: "Alimento sintético",
    category: "fruit_test",
    externalCode: food.externalCode,
    source: food.source,
    baseWeightGrams: "100",
    nutrients: [
      nutrient("carbohydrate_test", "g", "12.3456"),
      nutrient("energy_test", "kcal", "99999999.9999"),
      nutrient("fiber_test", "g", null),
      nutrient("sodium_test", "mg", "0"),
    ],
    measures: [
      {
        id: food.spoon,
        kind: "household",
        label: "colher sintética",
        weightGrams: "12.345",
        ...measure,
      },
      {
        id: food.portion,
        kind: "portion",
        label: "porção sintética",
        weightGrams: "50",
        ...measure,
      },
    ],
    proportional: null,
  });
  expect(reply.body.meta.requestId).toBe(reply.headers["x-request-id"]);

  const empty = await addFood(food.source.id, "Vazio sintético");
  const bare = await show(person, empty, { weightGrams: "10" }).expect(200);
  expect(bare.body.data).toMatchObject({
    category: null,
    nutrients: [],
    measures: [],
    proportional: { weightGrams: "10", nutrients: [] },
  });
});

test("computes amounts by weight, portion and household measure", async () => {
  const person = await account();
  const food = await detailed();
  const proportional = async (query: object) =>
    (await show(person, food.id, query).expect(200)).body.data.proportional;
  const values = async (query: object) =>
    (await proportional(query)).nutrients.map(
      (item: { amount: string | null }) => item.amount,
    );

  expect(await proportional({ weightGrams: "33.333" })).toEqual({
    weightGrams: "33.333",
    measureId: null,
    quantity: null,
    decimalPlaces: 4,
    rounding: "half_up",
    nutrients: [
      { code: "carbohydrate_test", unit: "g", amount: "4.1152" },
      { code: "energy_test", unit: "kcal", amount: "33333000" },
      { code: "fiber_test", unit: "g", amount: null },
      { code: "sodium_test", unit: "mg", amount: "0" },
    ],
  });
  expect(await values({ weightGrams: "99999.999" })).toEqual([
    "12345.5999",
    "99999998999.9",
    null,
    "0",
  ]);
  const spoons = await proportional({
    measureId: food.spoon.toUpperCase(),
    quantity: "2.50",
  });
  expect(spoons).toMatchObject({
    weightGrams: "30.8625",
    measureId: food.spoon,
    quantity: "2.5",
  });
  expect(spoons.nutrients[0].amount).toBe("3.8102");
  expect(await proportional({ measureId: food.portion })).toMatchObject({
    weightGrams: "50",
    quantity: "1",
  });
  expect((await values({ measureId: food.portion }))[0]).toBe("6.1728");
});

test("rejects invalid portions, foreign measures and bad identifiers", async () => {
  const person = await account();
  const food = await detailed();
  const other = await addFood(food.source.id, "Outro sintético");
  const foreign = await addMeasure(
    other,
    food.source.id,
    "unidade sintética",
    "household",
    "1",
  );
  const marker = "PRIVATE_QUERY_SYNTHETIC";
  for (const query of [
    { weightGrams: "0" },
    { weightGrams: "0.000" },
    { weightGrams: "-1" },
    { weightGrams: "1.0001" },
    { weightGrams: "100000" },
    { weightGrams: "1e2" },
    { weightGrams: "1,5" },
    { weightGrams: "NaN" },
    { weightGrams: "" },
    { weightGrams: marker },
    { weightGrams: "1", measureId: food.spoon },
    { weightGrams: "1", quantity: "1" },
    { quantity: "1" },
    { measureId: marker },
    { measureId: randomUUID() },
    { measureId: foreign },
    { measureId: food.spoon, quantity: "0" },
    { measureId: food.spoon, quantity: "10000" },
    { [marker]: marker },
  ]) {
    const reply = await show(person, food.id, query);
    expect(reply.status, JSON.stringify(query)).toBe(422);
    expect(reply.body.code).toBe("VALIDATION_ERROR");
    expect(reply.headers["content-type"]).toContain("problem+json");
    expect(reply.text).not.toContain(marker);
  }
  await show(person, food.id).query("weightGrams=1&weightGrams=2").expect(422);
  await show(person, marker).expect(422);
  await show(person, food.id).send({ x: 1 }).expect(422);
  await index(person).send({ x: 1 }).expect(422);
  for (const query of [
    { q: "a" },
    { q: "x".repeat(81) },
    { category: "Invalid" },
    { sourceId: marker },
    { limit: 0 },
    { limit: 101 },
    { cursor: "x.y" },
    { userId: person.userId },
  ]) {
    const reply = await index(person, query);
    expect(reply.status, JSON.stringify(query)).toBe(422);
    expect(reply.text).not.toContain(marker);
  }
  expect(logs.length).toBeGreaterThan(0);
  for (const secret of [marker, person.token]) {
    expect(logs.join("")).not.toContain(secret);
  }
});

test("shows only published foods and offers no write route", async () => {
  const person = await account();
  const source = await addSource();
  const published = await addFood(source.id, "Banana sintética");
  const hidden = [
    await addFood(source.id, "Banana rascunho", {
      status: "draft",
      published_at: null,
    }),
    await addFood(source.id, "Banana retirada", { status: "withdrawn" }),
  ];
  for (const query of [{}, { q: "banana" }, { sourceId: source.id }]) {
    const reply = await index(person, query).expect(200);
    expect(reply.body.data.map((item: { id: string }) => item.id)).toEqual([
      published,
    ]);
  }
  for (const id of [...hidden, randomUUID()]) {
    for (const query of [{}, { weightGrams: "1" }]) {
      const reply = await show(person, id, query).expect(404);
      expect(reply.body.code).toBe("NOT_FOUND");
      expect(reply.text).not.toContain("Banana");
    }
  }
  const auth = `Bearer ${person.token}`;
  await api.post(route).set("Authorization", auth).send({}).expect(404);
  for (const method of ["put", "patch", "delete"] as const) {
    await api[method](`${route}/${published}`)
      .set("Authorization", auth)
      .expect(404);
  }
  await show(person, published).expect(200);
});

test("searches by terms and filters, ignoring case and accents", async () => {
  const person = await account();
  const first = await addSource();
  const second = await addSource("2");
  const acai = await addFood(first.id, "Açaí sintético", {
    category: "fruit_test",
  });
  const banana = await addFood(first.id, "Banana sintética", {
    category: "fruit_test",
  });
  const milk = await addFood(first.id, "Leite 100% sintético_x");
  const bread = await addFood(second.id, "Pão sintético de açúcar", {
    category: "bakery_test",
  });
  const ids = async (query: object) =>
    (await index(person, query).expect(200)).body.data.map(
      (item: { id: string }) => item.id,
    );
  expect(await ids({})).toEqual([acai, banana, milk, bread]);
  expect(await ids({ q: "ACAI" })).toEqual([acai]);
  expect(await ids({ q: "  açúcar   PÃO " })).toEqual([bread]);
  expect(await ids({ q: "sintetic banana" })).toEqual([banana]);
  expect(await ids({ q: "banana acai" })).toEqual([]);
  // % and _ are text, not wildcards.
  expect(await ids({ q: "%%" })).toEqual([]);
  expect(await ids({ q: "0%" })).toEqual([milk]);
  expect(await ids({ q: "o_x" })).toEqual([milk]);
  expect(await ids({ q: "a_a" })).toEqual([]);
  expect(await ids({ q: "' OR 1=1 --" })).toEqual([]);
  expect(await ids({ category: "fruit_test" })).toEqual([acai, banana]);
  expect(await ids({ sourceId: second.id.toUpperCase() })).toEqual([bread]);
  expect(await ids({ q: "sintetico", category: "bakery_test" })).toEqual([
    bread,
  ]);
  expect(await ids({ sourceId: first.id, category: "bakery_test" })).toEqual(
    [],
  );
  const reply = await index(person, { q: "pao" }).expect(200);
  expect(reply.body.data[0]).toEqual({
    id: bread,
    name: "Pão sintético de açúcar",
    category: "bakery_test",
    externalCode: expect.any(String),
    source: second,
  });
  expect(reply.body.meta.pagination).toEqual({ nextCursor: null });
});

test("paginates ties without loss and binds the cursor", async () => {
  const person = await account();
  const other = await account();
  const source = await addSource();
  const fixed = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
  for (const [n, name] of [
    [5, "Zeta sintética"],
    [3, "Item sintético"],
    [1, "Item sintético"],
    [4, "Item sintetico"],
    [2, "Item sintético"],
  ] as const) {
    await addFood(source.id, name, { id: fixed(n), category: "tie_test" });
  }
  const expected = [1, 2, 3, 4, 5].map(fixed);

  for (const limit of [1, 2, 3, 100]) {
    const ids: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await index(person, {
        limit,
        ...(cursor && { cursor }),
      }).expect(200);
      ids.push(...page.body.data.map((item: { id: string }) => item.id));
      cursor = page.body.meta.pagination.nextCursor ?? undefined;
    } while (cursor && ids.length <= expected.length);
    expect(ids).toEqual(expected);
  }

  const first = await index(person, { limit: 2 }).expect(200);
  const cursor = String(first.body.meta.pagination.nextCursor);
  await index(other, { limit: 2, cursor }).expect(422);
  for (const changes of [
    { limit: 3 },
    { q: "item" },
    { category: "tie_test" },
    { sourceId: source.id },
  ]) {
    await index(person, { limit: 2, cursor, ...changes }).expect(422);
  }
  await index(person, { limit: 2, cursor: `A${cursor}` }).expect(422);
  // Another process has its own secret.
  await index(person, { limit: 2, cursor }, otherApi).expect(422);

  // Withdrawing the last food of a page does not restart or skip the next one.
  await sql.query(
    "UPDATE nutrition_foods SET status = 'withdrawn' WHERE id = $1",
    [fixed(2)],
  );
  const next = await index(person, { limit: 2, cursor }).expect(200);
  expect(next.body.data.map((item: { id: string }) => item.id)).toEqual([
    fixed(3),
    fixed(4),
  ]);

  time += 15 * 60 * 1000;
  person.token = await login(person.email);
  await index(person, { limit: 2, cursor }).expect(422);
});

test("denies missing, invalid, expired, revoked and disabled sessions", async () => {
  const source = await addSource();
  const id = await addFood(source.id, "Restrito sintético");
  for (const reply of [
    await api.get(route).expect(401),
    await api.get(`${route}/${id}`).expect(401),
    await api.get(`${route}/${randomUUID()}`).expect(401),
    await api.get(`${route}?limit=0`).expect(401),
    await api.get(route).set("Authorization", "Bearer a.b.c").expect(401),
    await api.get(`${route}/${id}`).set("Authorization", "Basic x").expect(401),
  ]) {
    expect(reply.body.code).toBe("UNAUTHENTICATED");
    expect(reply.text).not.toContain("Restrito");
  }
  for (const state of ["expired", "revoked", "disabled"]) {
    const person = await account();
    await index(person).expect(200);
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
    await index(person).expect(401);
    await show(person, id).expect(401);
  }
});

test("reads a food from one committed state", async () => {
  const person = await account();
  const food = await detailed();
  await sql.query("BEGIN");
  let pending: Promise<Response> | undefined;
  try {
    // The read starts, then waits for this table while the catalog changes.
    await sql.query(
      "LOCK TABLE nutrition_food_measures IN ACCESS EXCLUSIVE MODE",
    );
    pending = show(person, food.id).then((reply) => reply);
    const deadline = Date.now() + 1000;
    for (;;) {
      const { rows } = await sql.query(
        `SELECT 1 FROM pg_locks
         WHERE relation = 'nutrition_food_measures'::regclass AND NOT granted`,
      );
      if (rows.length) break;
      expect(Date.now()).toBeLessThan(deadline);
      await delay(10);
    }
    await addMeasure(
      food.id,
      food.source.id,
      "xícara sintética",
      "household",
      "200",
    );
    await sql.query("COMMIT");
  } catch (error) {
    await sql.query("ROLLBACK");
    throw error;
  }
  const reply = await pending;
  expect(reply?.status).toBe(200);
  expect(reply?.body.data.measures).toHaveLength(2);
  const later = await show(person, food.id).expect(200);
  expect(later.body.data.measures).toHaveLength(3);
});

test("sanitizes failures and recovers from them", async () => {
  const person = await account();
  const source = await addSource();
  const id = await addFood(source.id, "Falha sintética");
  const marker = "private_query_synthetic";

  await sql.query(
    "ALTER TABLE nutrition_foods RENAME COLUMN category TO test_hidden_column",
  );
  try {
    for (const reply of [
      await index(person, { q: marker }).expect(500),
      await show(person, id).expect(500),
    ]) {
      expect(reply.body.code).toBe("INTERNAL_ERROR");
      expect(reply.text).not.toMatch(/category|test_hidden|nutrition_foods/);
    }
  } finally {
    await sql.query(
      "ALTER TABLE nutrition_foods RENAME COLUMN test_hidden_column TO category",
    );
  }

  await sql.query("BEGIN");
  try {
    await sql.query("LOCK TABLE nutrition_foods IN ACCESS EXCLUSIVE MODE");
    for (const reply of [
      await index(person, { q: marker }).expect(503),
      await show(person, id).expect(503),
    ]) {
      expect(reply.body.code).toBe("DEPENDENCY_UNAVAILABLE");
      expect(reply.text).not.toContain("nutrition_foods");
    }
  } finally {
    await sql.query("ROLLBACK");
  }
  await index(person).expect(200);
  await show(person, id).expect(200);
  for (const secret of [marker, person.token, password]) {
    expect(logs.join("")).not.toContain(secret);
  }
});

test("the database enforces the constraints of the catalog", async () => {
  const source = await addSource();
  const food = await addFood(source.id, "Base sintética", {
    external_code: "SYN-BASE",
  });
  const nutrient = await addNutrient("base_test", "g");
  await addAmount(food, nutrient, "1");
  await addMeasure(food, source.id, "base sintética", "portion", "1");

  const rejects = async (
    table: string,
    row: Record<string, unknown>,
    code: string,
    constraint?: string,
  ) => {
    await expect(
      insert(table, row),
      `${table} ${JSON.stringify(row)}`,
    ).rejects.toMatchObject({ code, ...(constraint && { constraint }) });
  };
  const sourceRow = { name: "Outra", version: "1", reference: "r" };
  for (const column of ["name", "version", "reference"]) {
    for (const value of ["", " x "]) {
      await rejects(
        "nutrition_sources",
        { ...sourceRow, [column]: value },
        "23514",
        `nutrition_sources_${column}_check`,
      );
    }
  }
  await rejects(
    "nutrition_sources",
    { ...sourceRow, name: source.name },
    "23505",
  );

  const valid = foodRow(source.id, "Válido sintético");
  for (const [changes, constraint] of [
    [{ external_code: "" }, "external_code"],
    [{ name: " x", search_name: " x" }, "name"],
    [{ search_name: "Válido sintético" }, "search_name"],
    [{ category: "Invalid" }, "category"],
    [{ status: "hidden" }, "status"],
    [{ published_at: null }, "publication"],
    [{ status: "draft" }, "publication"],
    [{ status: "withdrawn", published_at: null }, "publication"],
  ] as const) {
    await rejects(
      "nutrition_foods",
      { ...valid, ...changes },
      "23514",
      `nutrition_foods_${constraint}_check`,
    );
  }
  await rejects(
    "nutrition_foods",
    { ...valid, external_code: "SYN-BASE" },
    "23505",
  );
  await rejects(
    "nutrition_foods",
    { ...valid, source_id: randomUUID() },
    "23503",
  );

  const nutrientRow = { code: "valid_test", name: "n", unit: "g" };
  for (const [column, value] of [
    ["code", "Invalid"],
    ["name", ""],
    ["unit", "lb"],
  ] as const) {
    await rejects(
      "nutrition_nutrients",
      { ...nutrientRow, [column]: value },
      "23514",
      `nutrition_nutrients_${column}_check`,
    );
  }
  await rejects(
    "nutrition_nutrients",
    { ...nutrientRow, code: "base_test" },
    "23505",
  );

  const empty = await addFood(source.id, "Sem dados sintético");
  const amount = { food_id: empty, nutrient_id: nutrient };
  await rejects(
    "nutrition_food_nutrients",
    { ...amount, food_id: food },
    "23505",
  );
  await rejects(
    "nutrition_food_nutrients",
    { ...amount, nutrient_id: randomUUID() },
    "23503",
  );

  const measure = {
    food_id: empty,
    source_id: source.id,
    kind: "portion",
    label: "medida",
    weight_grams: "1",
    evidence: "e",
  };
  for (const [column, value] of [
    ["kind", "cup"],
    ["label", ""],
    ["weight_grams", "0"],
    ["weight_grams", "-1"],
    ["weight_grams", "NaN"],
    ["evidence", " "],
  ] as const) {
    await rejects(
      "nutrition_food_measures",
      { ...measure, [column]: value },
      "23514",
      `nutrition_food_measures_${column}_check`,
    );
  }
  await rejects(
    "nutrition_food_measures",
    { ...measure, food_id: food, label: "base sintética" },
    "23505",
  );
  await rejects(
    "nutrition_food_measures",
    { ...measure, source_id: randomUUID() },
    "23503",
  );

  for (const [table, id] of [
    ["nutrition_sources", source.id],
    ["nutrition_foods", food],
    ["nutrition_nutrients", nutrient],
  ] as const) {
    await expect(
      sql.query(`DELETE FROM ${table} WHERE id = $1`, [id]),
    ).rejects.toMatchObject({ code: "23503" });
  }
});

test("rejects excess scale and range in SQL instead of rounding", async () => {
  const source = await addSource();
  const food = await addFood(source.id, "Escala sintética");
  const nutrient = await addNutrient("scale_test", "g");

  for (const value of [
    "-0.00001",
    "-0.0001",
    "0.00001",
    "0.00000000000000000001",
    "1e-20",
    "1.00000",
    "12.34567",
    // numeric(12,4) would round this one up to the ceiling.
    "99999999.99999",
    "100000000",
    "100000000.0001",
    "1e20",
    "NaN",
    "Infinity",
    "-Infinity",
  ]) {
    await expect(
      addAmount(food, nutrient, value),
      `amount ${value}`,
    ).rejects.toMatchObject({
      code: "23514",
      constraint: "nutrition_food_nutrients_amount_per_100g_check",
    });
  }
  for (const value of [
    "-0.001",
    "0",
    "0.000",
    "0.0001",
    "0.00000000000000000001",
    "1e-20",
    "1.0000",
    "99999.9999",
    "100000",
    "100000.001",
    "NaN",
    "Infinity",
    "-Infinity",
  ]) {
    await expect(
      addMeasure(food, source.id, "escala", "portion", value),
      `weight ${value}`,
    ).rejects.toMatchObject({
      code: "23514",
      constraint: "nutrition_food_measures_weight_grams_check",
    });
  }

  // Accepted values are stored exactly as sent.
  for (const value of ["0", "0.0001", "12.5", "99999999.9999"]) {
    const id = await addAmount(food, nutrient, value);
    const { rows } = await sql.query(
      `SELECT amount_per_100g::text AS value
       FROM nutrition_food_nutrients WHERE id = $1`,
      [id],
    );
    expect(rows).toEqual([{ value }]);
    await sql.query("DELETE FROM nutrition_food_nutrients WHERE id = $1", [id]);
  }
  for (const value of ["0.001", "1", "12.500", "99999.999"]) {
    const id = await addMeasure(food, source.id, value, "portion", value);
    const { rows } = await sql.query(
      `SELECT weight_grams::text AS value
       FROM nutrition_food_measures WHERE id = $1`,
      [id],
    );
    expect(rows).toEqual([{ value }]);
  }
});

test("searches names and terms with consecutive spaces", async () => {
  const person = await account();
  const source = await addSource();
  // Stored with the application normalization: the CHECK must agree with it.
  const name = "Pão   sintético\u00a0\u00a0muito \t\n duplo";
  const id = await addFood(source.id, name);
  const { rows } = await sql.query(
    "SELECT search_name FROM nutrition_foods WHERE id = $1",
    [id],
  );
  expect(rows).toEqual([{ search_name: "pao sintetico muito duplo" }]);
  for (const q of [
    "sintetico muito",
    "  pao     duplo  ",
    "pão\u00a0\u00a0sintético",
    "duplo    pao",
  ]) {
    const reply = await index(person, { q }).expect(200);
    expect(reply.body.data, JSON.stringify(q)).toMatchObject([{ id, name }]);
  }
  for (const q of ["     ", "a     ", "  \u00a0 a \u00a0 "]) {
    await index(person, { q }).expect(422);
  }

  for (const [foodName, searchName] of [
    ["Outro  nome", "outro  nome"],
    ["Outro nome", " outro nome"],
    ["Outro nome", "outro nome "],
    // Only a combining mark: nothing is left to search.
    ["\u0301", ""],
  ] as const) {
    await expect(
      addFood(source.id, foodName, { search_name: searchName }),
      JSON.stringify(searchName),
    ).rejects.toMatchObject({
      code: "23514",
      constraint: "nutrition_foods_search_name_check",
    });
  }
});

test("the OpenAPI document describes the implemented routes", async () => {
  const document = (await api.get("/openapi.json").expect(200)).body;
  await SwaggerParser.validate(structuredClone(document));
  const list = document.paths[route];
  const detail = document.paths[`${route}/{foodId}`];
  expect(Object.keys(list)).toEqual(["get"]);
  expect(Object.keys(detail)).toEqual(["get"]);
  const data = (path: typeof list) =>
    path.get.responses[200].content["application/json"].schema.properties.data;
  const names = (path: typeof list) =>
    path.get.parameters.map((item: { name: string }) => item.name);
  expect(names(list)).toEqual(["q", "category", "sourceId", "limit", "cursor"]);
  expect(names(detail)).toEqual([
    "foodId",
    "weightGrams",
    "measureId",
    "quantity",
  ]);
  const person = await account();
  const food = await detailed();
  const listed = await index(person).expect(200);
  expect(Object.keys(listed.body.data[0]).sort()).toEqual(
    [...data(list).items.required].sort(),
  );
  const shown = await show(person, food.id, { weightGrams: "1" }).expect(200);
  expect(Object.keys(shown.body.data).sort()).toEqual(
    [...data(detail).required].sort(),
  );
  expect(Object.keys(shown.body.data.proportional).sort()).toEqual(
    [...data(detail).properties.proportional.required].sort(),
  );
});

/** Every row of every table that existed before this phase. */
async function snapshot(source: pg.Client) {
  const { rows: tables } = await source.query<{ name: string }>(
    `SELECT tablename AS name FROM pg_tables
     WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
       AND tablename NOT LIKE 'nutrition%'
     ORDER BY tablename`,
  );
  const result: Record<string, string[]> = {};
  for (const { name } of tables) {
    const { rows } = await source.query<{ row: string }>(
      `SELECT row_to_json(t)::text AS row FROM "${name}" t ORDER BY 1`,
    );
    result[name] = rows.map((item) => item.row);
  }
  return result;
}

test("upgrades a populated F6 database, preserving data and without drift", async () => {
  await sql.query("CREATE DATABASE upgrade_f6");
  const address = new URL(String(container?.getConnectionUri()));
  address.pathname = "/upgrade_f6";
  const url = address.toString();
  const directory = mkdtempSync(join(tmpdir(), "eyvo-f6-"));
  let database: ReturnType<typeof createDatabase> | undefined;
  let direct: pg.Client | undefined;
  try {
    // Published F6 has every migration except the nutrition one.
    cpSync("prisma/schema.prisma", join(directory, "schema.prisma"));
    cpSync("prisma/migrations", join(directory, "migrations"), {
      recursive: true,
      filter: (path) => basename(path) !== migration,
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
      direct?.query("SELECT to_regclass('nutrition_foods')::text AS name");
    expect((await table())?.rows).toEqual([{ name: null }]);

    database = createDatabase(url);
    const target = await client(database);
    const person = await account(target);
    const authorization = `Bearer ${person.token}`;
    await target
      .post("/api/v1/glucose/readings")
      .set("Authorization", authorization)
      .set("Idempotency-Key", randomUUID())
      .send({
        externalId: randomUUID(),
        measuredAt: "2026-12-31T11:00:00.000Z",
        value: "100",
        unit: "mg/dL",
      })
      .expect(201);
    const administration = await target
      .post("/api/v1/insulin/administrations")
      .set("Authorization", authorization)
      .set("Idempotency-Key", randomUUID())
      .send({
        externalId: randomUUID(),
        administeredAt: "2026-12-31T11:30:00.000Z",
        insulinType: "rapid_acting",
        dose: "1.25",
        unit: "U",
        method: "pen",
      })
      .expect(201);
    const before = await snapshot(direct);
    expect(before.glucose_readings).toHaveLength(1);
    expect(before.insulin_administrations).toHaveLength(1);

    prismaMigration(url, "migrate", "deploy");
    prismaMigration(url, "migrate", "deploy");
    assertNoDrift(url);

    expect((await table())?.rows).toEqual([{ name: "nutrition_foods" }]);
    expect(await snapshot(direct)).toEqual(before);
    const history = await target
      .get("/api/v1/insulin/administrations")
      .set("Authorization", authorization)
      .expect(200);
    expect(history.body.data).toEqual([administration.body.data]);
    // No seed: the migration creates an empty catalog.
    const catalog = await index(person, {}, target).expect(200);
    expect(catalog.body.data).toEqual([]);
  } finally {
    await database?.close();
    await direct?.end();
    rmSync(directory, { recursive: true, force: true });
  }
});
