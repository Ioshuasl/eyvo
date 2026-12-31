import { test, expect, vi } from "vitest";
import request from "supertest";
import { pino } from "pino";
import SwaggerParser from "@apidevtools/swagger-parser";
import { createApp } from "../src/app.js";
import { readEnvironment } from "../src/infra/config/environment.js";
import { start } from "../src/server.js";
import { apiDocument } from "../src/bootstrap/openapi.js";
import { ephemeralKeys } from "./fixtures/ephemeral_keys.mjs";
const quiet = pino({ enabled: false });
const ok = async () => {};
const path = "/api/v1/health/";
test("invalid environment before listen", () => {
  for (const DATABASE_URL of [undefined, "http://localhost", "secret"])
    expect(() => readEnvironment({ DATABASE_URL })).toThrow("DATABASE_URL");
  expect(() =>
    readEnvironment({ DATABASE_URL: "postgres://localhost/test", PORT: "0" }),
  ).toThrow("PORT");
});
test("health contract, isolation and request correlation", async () => {
  const probe = vi.fn(ok);
  const api = request(createApp(probe, quiet));
  for (const status of ["live", "ready"]) {
    const res = await api.get(path + status).expect(200);
    expect(res.headers["x-request-id"]).toMatch(/^[a-f0-9-]{36}$/);
    expect(res.body).toEqual({
      data: { status },
      meta: { requestId: res.headers["x-request-id"] },
    });
    expect(probe).toHaveBeenCalledTimes(status === "live" ? 0 : 1);
  }
  for (const route of ["/missing", "/docs", "/openapi.json"]) {
    const res = await api.get(route).expect(404);
    expect(res.body.code).toBe("NOT_FOUND");
  }
});
test("sanitized error and logs", async () => {
  let logs = "";
  const logger = pino(
    { base: null },
    {
      write: (line: string) => {
        logs += line;
      },
    },
  );
  const api = request(
    createApp(async () => {
      throw Error("SECRET");
    }, logger),
  );
  const res = await api
    .get(path + "ready?x=SECRET")
    .set("Authorization", "Bearer SECRET")
    .expect(503)
    .expect("Content-Type", /problem\+json/);
  expect(res.body).toEqual({
    type: "about:blank",
    title: "Service Unavailable",
    status: 503,
    code: "DEPENDENCY_UNAVAILABLE",
    requestId: res.headers["x-request-id"],
  });
  expect(logs).toContain(res.body.requestId);
  expect(logs + res.text).not.toContain("SECRET");
});
test("timeout after two seconds", async () => {
  const before = performance.now();
  await request(createApp(() => new Promise(() => {}), quiet))
    .get(path + "ready")
    .timeout(3500)
    .expect(503);
  expect(performance.now() - before).toBeGreaterThanOrEqual(1950);
});
test("valid local OpenAPI and UI", async () => {
  const api = request(
    createApp(ok, quiet, true, { mount: () => {}, document: apiDocument }),
  );
  const doc = (await api.get("/openapi.json").expect(200)).body;
  await SwaggerParser.validate(doc);
  expect(Object.keys(doc.paths).sort()).toEqual([
    "/api/v1/auth/login",
    "/api/v1/auth/logout",
    "/api/v1/auth/refresh",
    "/api/v1/auth/register",
    "/api/v1/auth/sessions",
    "/api/v1/auth/sessions/{sessionId}",
    "/api/v1/glucose/readings",
    "/api/v1/glucose/sources",
    "/api/v1/glucose/sources/{id}/credential",
    "/api/v1/glucose/stream",
    "/api/v1/glucose/sync",
    "/api/v1/glucose/xdrip/v1/entries",
    path + "live",
    path + "ready",
    "/api/v1/insulin/administrations",
    "/api/v1/nutrition/foods",
    "/api/v1/nutrition/foods/{foodId}",
    "/api/v1/users/me",
  ]);
  await api.get("/docs/").expect(200);
});
test("shutdown is idempotent", async () => {
  const app = await start({
    ...ephemeralKeys().env,
    NODE_ENV: "test",
    DATABASE_URL: "postgresql://localhost/test",
    PORT: "0",
  });
  await Promise.all([app.shutdown(), app.shutdown()]);
  expect(app.server.listening).toBe(false);
});
