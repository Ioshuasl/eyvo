import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

export function prismaMigration(url: string, ...args: string[]): string {
  return execFileSync(
    process.execPath,
    [resolve("node_modules/prisma/build/index.js"), ...args],
    {
      env: { ...process.env, DATABASE_URL: url },
      encoding: "utf8",
    },
  );
}
