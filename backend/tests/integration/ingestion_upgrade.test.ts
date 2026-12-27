import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { createDatabase } from "../../src/infra/database/database.js";
import { seedManualHistory } from "../fixtures/history.js";
import { prismaMigration } from "../fixtures/migrate.js";

/** Applies only the given migrations, as an older release would have. */
function deployOnly(url: string, directory: string, migrations: string[]) {
  for (const path of [...migrations, "migration_lock.toml"]) {
    cpSync(
      `prisma/migrations/${path}`,
      resolve(directory, "migrations", path),
      {
        recursive: true,
      },
    );
  }
  cpSync("prisma/schema.prisma", resolve(directory, "schema.prisma"));
  writeFileSync(
    resolve(directory, "prisma.config.mjs"),
    `import { defineConfig } from "prisma/config";
export default defineConfig({
  schema: "schema.prisma",
  migrations: { path: "migrations" },
  datasource: { url: process.env.DATABASE_URL },
});
`,
  );
  execFileSync(
    process.execPath,
    [
      resolve("node_modules/prisma/build/index.js"),
      "migrate",
      "deploy",
      "--config",
      resolve(directory, "prisma.config.mjs"),
    ],
    { env: { ...process.env, DATABASE_URL: url } },
  );
}

const F2 = ["20261213000100_identity", "20261222000100_glucose"];

test("F3-T37: applies the ingestion migration over a populated F2 database", async () => {
  const container = await new PostgreSqlContainer("postgres:17-alpine").start();
  // Inside backend/ so that the temporary configuration resolves "prisma".
  const f2 = mkdtempSync(resolve("tmp-f2-"));
  try {
    const url = container.getConnectionUri();
    deployOnly(url, f2, F2);
    const db = createDatabase(url);
    try {
      const before = await seedManualHistory(db.client);
      const output = prismaMigration(url, "migrate", "deploy");
      expect(output).toContain("20261223000100_ingestion");
      expect(output).not.toContain("20261222000100_glucose");
      prismaMigration(
        url,
        "migrate",
        "diff",
        "--from-config-datasource",
        "--to-schema",
        "prisma/schema.prisma",
        "--exit-code",
      );
      expect(await before.read()).toEqual(before.expected);
      expect(await db.client.glucoseOutboxEvent.count()).toBe(0);
    } finally {
      await db.close();
    }
  } finally {
    rmSync(f2, { recursive: true, force: true });
    await container.stop();
  }
}, 120000);

test("F3.1-T40: upgrades a populated F3 database without losing anything", async () => {
  const container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const f3 = mkdtempSync(resolve("tmp-f3-"));
  try {
    const url = container.getConnectionUri();
    deployOnly(url, f3, [...F2, "20261223000100_ingestion"]);
    const db = createDatabase(url);
    try {
      const manual = await seedManualHistory(db.client);
      // Rows written with raw SQL: the F3 tables lack the new columns.
      const owner = randomUUID();
      await db.client.$executeRawUnsafe(`
        WITH u AS (INSERT INTO users (id, email_normalized) VALUES ('${owner}', 'f3@example.invalid') RETURNING id),
        s AS (INSERT INTO glucose_sources (owner_id, kind, source_key) SELECT id, 'xdrip', 'k' FROM u RETURNING id, owner_id),
        c AS (INSERT INTO glucose_source_credentials (owner_id, source_id, token_hash) SELECT owner_id, id, decode(repeat('ab', 32), 'hex') FROM s),
        a AS (INSERT INTO security_events (event_type, actor_id, request_id) SELECT 'glucose_credential.issued', id, gen_random_uuid() FROM u),
        t AS (INSERT INTO glucose_streams (owner_id, revision) SELECT id, 4 FROM u RETURNING id),
        r AS (INSERT INTO glucose_readings (owner_id, source_id, external_id, measured_at, received_at, value, unit, revision)
              SELECT owner_id, s.id, 'sgv:' || n, now(), now(), 100 + n, 'mg/dL', n FROM s, generate_series(1, 4) AS n
              RETURNING id, owner_id, revision),
        e AS (INSERT INTO glucose_outbox_events (type, schema_version, owner_id, reading_id, stream_id, stream_version, correlation_id, occurred_at)
              SELECT 'glucose.reading.created', 1, r.owner_id, r.id, t.id, r.revision, gen_random_uuid(), now() FROM r, t
              RETURNING id, stream_version)
        INSERT INTO glucose_outbox_deliveries (event_id, consumer, status, attempts, next_attempt_at, processed_at, failed_at)
        SELECT id, 'glucose.changed_notifier',
               (ARRAY['pending', 'published', 'processed', 'failed'])[stream_version], stream_version, now(),
               CASE WHEN stream_version = 3 THEN now() END,
               CASE WHEN stream_version = 4 THEN now() END
        FROM e
      `);
      const snapshot = () =>
        db.client.$queryRawUnsafe(`
          SELECT
            (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM glucose_readings r) AS readings,
            (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM glucose_source_credentials c) AS credentials,
            (SELECT jsonb_agg(to_jsonb(a) - 'resource_id' - 'credential_id' ORDER BY a.id) FROM security_events a) AS audit,
            (SELECT jsonb_agg(to_jsonb(d) - 'attempt_token' - 'attempt_expires_at' ORDER BY d.id) FROM glucose_outbox_deliveries d) AS deliveries
        `);
      const before = await snapshot();
      const output = prismaMigration(url, "migrate", "deploy");
      expect(output).toContain("20261223000200_hardening");
      expect(output).not.toContain("20261223000100_ingestion");
      prismaMigration(
        url,
        "migrate",
        "diff",
        "--from-config-datasource",
        "--to-schema",
        "prisma/schema.prisma",
        "--exit-code",
      );
      expect(await snapshot()).toEqual(before);
      expect(await manual.read()).toEqual(manual.expected);
      expect(
        await db.client.glucoseOutboxDelivery.count({
          where: { attemptToken: null },
        }),
      ).toBe(4);
      expect(
        await db.client.securityEvent.findFirst({
          select: { resourceId: true },
        }),
      ).toEqual({ resourceId: null });
    } finally {
      await db.close();
    }
  } finally {
    rmSync(f3, { recursive: true, force: true });
    await container.stop();
  }
}, 120000);
