import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { expect, test } from "vitest";
import {
  createDatabase,
  databaseOperation,
} from "../../src/infra/database/database.js";
import { DependencyUnavailable } from "../../src/shared/errors/dependency_unavailable.js";
import { tcpSwitch } from "../fixtures/tcp_switch.js";

test("an exhausted, interrupted or slow database is unavailable, not an internal error", async () => {
  const container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const db = createDatabase(container.getConnectionUri());
  try {
    const attempts = await Promise.allSettled(
      Array.from({ length: 12 }, () =>
        db.transaction(async (tx) => {
          await tx.$queryRaw`SELECT pg_sleep(1.2)::text`;
          await tx.$queryRaw`SELECT pg_sleep(1.2)::text`;
        }),
      ),
    );
    const refused = attempts.flatMap((attempt) =>
      attempt.status === "rejected" ? [attempt.reason as unknown] : [],
    );
    expect(refused.length).toBeGreaterThan(0);
    for (const reason of refused) {
      expect(reason).toBeInstanceOf(DependencyUnavailable);
    }
    // What a restarting server or a statement timeout reports.
    for (const interrupted of [
      "SELECT pg_terminate_backend(pg_backend_pid())::text",
      "SELECT pg_sleep(1.7)::text",
    ]) {
      await expect(
        db.transaction((tx) => tx.$queryRawUnsafe(interrupted)),
      ).rejects.toBeInstanceOf(DependencyUnavailable);
    }
    // The connection is lost between two statements of one transaction.
    await expect(
      db.transaction(async (tx) => {
        const [own] = await tx.$queryRaw<
          { pid: number }[]
        >`SELECT pg_backend_pid() AS pid`;
        await db.client
          .$queryRaw`SELECT pg_terminate_backend(${own?.pid}::int)::text`;
        await new Promise((done) => setTimeout(done, 200));
        await tx.$queryRaw`SELECT 1`;
      }),
    ).rejects.toBeInstanceOf(DependencyUnavailable);
  } finally {
    await db.close();
    await container.stop();
  }
}, 120_000);

test("a connection cut at any point is an unavailable dependency", async () => {
  const container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const relay = await tcpSwitch(container.getHost(), container.getPort());
  const url = new URL(container.getConnectionUri());
  url.hostname = "127.0.0.1";
  url.port = String(relay.port);
  const db = createDatabase(url.href);
  try {
    for (let round = 0; round < 15; round++) {
      relay.set(true);
      await db.probe();
      const running = [
        databaseOperation(
          () => db.client.$queryRaw`SELECT pg_sleep(0.2)::text`,
        ),
        db.transaction(async (tx) => {
          await tx.$queryRaw`SELECT 1`;
          await tx.$queryRaw`SELECT pg_sleep(0.2)::text`;
        }),
      ].map((run) => run.catch((error: unknown) => error));
      await new Promise((done) => setTimeout(done, round * 5));
      relay.set(false);
      const failures = [
        ...(await Promise.all(running)),
        await databaseOperation(() => db.probe()).catch(
          (error: unknown) => error,
        ),
      ];
      for (const failure of failures) {
        expect(failure).toBeInstanceOf(DependencyUnavailable);
      }
    }
  } finally {
    await db.close();
    await relay.close();
    await container.stop();
  }
}, 120_000);

test("instants do not depend on the time zone configured in the database", async () => {
  const container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const url = container.getConnectionUri();
  const setup = createDatabase(url);
  let db: ReturnType<typeof createDatabase> | undefined;
  try {
    await setup.client.$executeRawUnsafe(
      `ALTER DATABASE "${container.getDatabase()}" SET timezone = 'America/New_York'`,
    );
    db = createDatabase(url);
    // 02:30 does not exist in New York on that day.
    const instant = new Date("2026-03-08T02:30:00.000Z");
    const [read] = await db.client.$queryRaw<{ at: Date; epoch: number }[]>`
      SELECT at, extract(epoch FROM at)::float8 AS epoch
      FROM (SELECT ${instant}::timestamptz AS at) AS sent
    `;
    expect(read).toEqual({ at: instant, epoch: instant.getTime() / 1000 });
  } finally {
    await db?.close();
    await setup.close();
    await container.stop();
  }
}, 120_000);
