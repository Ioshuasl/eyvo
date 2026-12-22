import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { expect, test } from "vitest";
import { createDatabase } from "../../src/infra/database/database.js";
import { prismaMigration } from "../fixtures/migrate.js";

test("applies the glucose migration on top of a populated F1 database", async () => {
  const container = await new PostgreSqlContainer("postgres:17-alpine").start();
  // Inside backend/ so that the temporary configuration resolves "prisma".
  const f1 = mkdtempSync(resolve("tmp-f1-"));
  try {
    const url = container.getConnectionUri();
    cpSync(
      "prisma/migrations/20261213000100_identity",
      resolve(f1, "migrations/20261213000100_identity"),
      { recursive: true },
    );
    cpSync(
      "prisma/migrations/migration_lock.toml",
      resolve(f1, "migrations/migration_lock.toml"),
    );
    cpSync("prisma/schema.prisma", resolve(f1, "schema.prisma"));
    writeFileSync(
      resolve(f1, "prisma.config.mjs"),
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
        resolve(f1, "prisma.config.mjs"),
      ],
      { env: { ...process.env, DATABASE_URL: url } },
    );
    const db = createDatabase(url);
    try {
      await db.client.$executeRaw`
        INSERT INTO users (email_normalized) VALUES ('upgrade@example.invalid')
      `;
      const output = prismaMigration(url, "migrate", "deploy");
      expect(output).toContain("20261222000100_glucose");
      expect(output).not.toContain("20261213000100_identity");
      prismaMigration(
        url,
        "migrate",
        "diff",
        "--from-config-datasource",
        "--to-schema",
        "prisma/schema.prisma",
        "--exit-code",
      );
      expect(await db.client.user.count()).toBe(1);
      expect(await db.client.glucoseReading.count()).toBe(0);
    } finally {
      await db.close();
    }
  } finally {
    rmSync(f1, { recursive: true, force: true });
    await container.stop();
  }
}, 120000);
