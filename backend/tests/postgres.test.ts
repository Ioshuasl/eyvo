import { createServer, connect, type Socket } from "node:net";
import { once } from "node:events";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { test, expect } from "vitest";
import request from "supertest";
import { pino } from "pino";
import { createDatabase } from "../src/infra/database/database.js";
import { createApp } from "../src/app.js";

test("PostgreSQL: healthy, disconnected, recovered on the same app", async () => {
  const container = process.env.EYVO_TEST_DATABASE_URL
    ? undefined
    : await new PostgreSqlContainer("postgres:17-alpine").start();
  const url = new URL(
    container?.getConnectionUri() ?? process.env.EYVO_TEST_DATABASE_URL!,
  );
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
    proxy.listen(0, "127.0.0.1");
    await once(proxy, "listening");
    const address = proxy.address();
    if (!address || typeof address === "string") throw Error("missing port");
    url.hostname = "127.0.0.1";
    url.port = String(address.port);
    const db = createDatabase(url.href);
    const api = request(createApp(db.probe, pino({ enabled: false })));
    try {
      const ready = () => api.get("/api/v1/health/ready");
      await ready().expect(200);
      online = false;
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect((await ready().expect(503)).body.code).toBe(
        "DEPENDENCY_UNAVAILABLE",
      );
      await api.get("/api/v1/health/live").expect(200);
      online = true;
      await ready().expect(200);
    } finally {
      await db.close();
    }
  } finally {
    for (const socket of sockets) socket.destroy();
    proxy.close();
    await container?.stop();
  }
}, 120000);
