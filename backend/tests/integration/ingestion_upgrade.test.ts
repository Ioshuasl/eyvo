import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { expect, test } from "vitest";
import { createDatabase } from "../../src/infra/database/database.js";
import { seedManualHistory } from "../fixtures/history.js";
import { prismaMigration } from "../fixtures/migrate.js";

test("F3-T37: applies the ingestion migration over a populated F2 database", async () => {
  const container = await new PostgreSqlContainer("postgres:17-alpine").start();
  // Inside backend/ so that the temporary configuration resolves "prisma".
  const f2 = mkdtempSync(resolve("tmp-f2-"));
  try {
    const url = container.getConnectionUri();
    for (const path of [
      "20261213000100_identity",
      "20261222000100_glucose",
      "migration_lock.toml",
    ]) {
      cpSync(`prisma/migrations/${path}`, resolve(f2, "migrations", path), {
        recursive: true,
      });
    }
    cpSync("prisma/schema.prisma", resolve(f2, "schema.prisma"));
    writeFileSync(
      resolve(f2, "prisma.config.mjs"),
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
        resolve(f2, "prisma.config.mjs"),
      ],
      { env: { ...process.env, DATABASE_URL: url } },
    );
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
