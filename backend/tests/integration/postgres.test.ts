import { createServer, connect, type Socket } from "node:net";
import { once } from "node:events";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { test, expect } from "vitest";
import request from "supertest";
import { pino } from "pino";
import { createDatabase } from "../../src/infra/database/database.js";
import { createApp } from "../../src/app.js";
import { composeIdentity } from "../../src/bootstrap/identity.js";
import { apiDocument } from "../../src/bootstrap/openapi.js";
import { ephemeralKeys } from "../fixtures/ephemeral_keys.mjs";
import { prismaMigration } from "../fixtures/migrate.js";

test("T01/T20 PostgreSQL: health and authorization fail closed and recover on the same app", async () => {
  const container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const url = new URL(container.getConnectionUri());
  const host = url.hostname,
    port = Number(url.port || 5432);
  let online = true;
  const sockets = new Set<Socket>();
  const proxy = createServer((socket) => {
    if (!online) {
      socket.destroy();
      return;
    }
    const upstream = connect(port, host);
    const close = () => {
      socket.destroy();
      upstream.destroy();
      sockets.delete(socket);
    };
    sockets.add(socket);
    socket.on("error", close).on("close", close);
    upstream.on("error", close).on("close", close);
    socket.pipe(upstream).pipe(socket);
  });
  try {
    prismaMigration(url.href, "migrate", "deploy");
    proxy.listen(0, "127.0.0.1");
    await once(proxy, "listening");
    const address = proxy.address();
    if (!address || typeof address === "string") throw Error("missing port");
    url.hostname = "127.0.0.1";
    url.port = String(address.port);
    const db = createDatabase(url.href);
    try {
      const mount = await composeIdentity(db, ephemeralKeys().env);
      const api = request(
        createApp(db.probe, pino({ enabled: false }), false, {
          mount,
          document: apiDocument,
        }),
      );
      const ready = () => api.get("/api/v1/health/ready");
      const credentials = {
        email: "outage@example.invalid",
        password: "fixture password with spaces",
      };
      await api.post("/api/v1/auth/register").send(credentials).expect(200);
      const login = await api
        .post("/api/v1/auth/login")
        .send(credentials)
        .expect(200);
      const profile = () =>
        api
          .get("/api/v1/users/me")
          .set("Authorization", `Bearer ${login.body.data.accessToken}`);
      await ready().expect(200);
      await profile().expect(200);
      online = false;
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect((await ready().expect(503)).body.code).toBe(
        "DEPENDENCY_UNAVAILABLE",
      );
      await api.get("/api/v1/health/live").expect(200);
      const denied = await profile().expect(503);
      expect(denied.body.code).toBe("DEPENDENCY_UNAVAILABLE");
      expect(denied.text).not.toContain(credentials.email);
      expect(denied.text).not.toContain(login.body.data.accessToken);
      online = true;
      await ready().expect(200);
      await profile().expect(200);
    } finally {
      await db.close();
    }
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => proxy.close(() => resolve()));
    await container.stop();
  }
}, 120000);
