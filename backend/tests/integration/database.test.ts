import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { expect, test } from "vitest";
import { createDatabase } from "../../src/infra/database/database.js";
import { DependencyUnavailable } from "../../src/shared/errors/dependency_unavailable.js";

test("an exhausted pool is an unavailable dependency, not an internal error", async () => {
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
  } finally {
    await db.close();
    await container.stop();
  }
}, 120_000);
