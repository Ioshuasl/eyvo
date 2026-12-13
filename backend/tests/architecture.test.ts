import { test, expect } from "vitest";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  copyFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { spawnSync } from "node:child_process";

test("graph rejects shared leaks, private type reexports, cycles and concrete adapters", () => {
  const cwd = mkdtempSync(join(tmpdir(), "eyvo-graph-"));
  function put(file: string, source: string) {
    const target = join(cwd, file);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, source);
  }
  try {
    copyFileSync(
      ".dependency-cruiser.cjs",
      join(cwd, ".dependency-cruiser.cjs"),
    );
    put(
      "tsconfig.json",
      JSON.stringify({ compilerOptions: { paths: { "@src/*": ["./src/*"] } } }),
    );
    const run = () =>
      spawnSync(
        process.execPath,
        [
          resolve("node_modules/dependency-cruiser/bin/dependency-cruiser.mjs"),
          "--config",
          ".dependency-cruiser.cjs",
          "src",
        ],
        { cwd, encoding: "utf8" },
      );
    put("src/packages/user/user_public.ts", "export type Id = string");
    put(
      "src/packages/auth/services/auth_show_service.ts",
      'export type {Id} from "@src/packages/user/user_public"',
    );
    put("src/infra/db.ts", "export const db=1");
    const valid = run();
    expect(valid.status, valid.stderr + valid.stdout).toBe(0);
    put("src/packages/user/user_module.ts", "export type Id = string");
    put(
      "src/packages/auth/auth_public.ts",
      'export type {Id} from "../user/user_public"',
    );
    put(
      "src/packages/user/user_public.ts",
      'export type Id = string; import "../auth/auth_public"',
    );
    put(
      "src/packages/auth/services/auth_show_service.ts",
      'export type {Id} from "@src/packages/user/user_module"; export {db} from "@src/infra/db"',
    );
    put("src/shared/a.ts", 'import "./b"; import "../infra/db"');
    put("src/shared/b.ts", 'import "./a"');
    const invalid = run();
    expect(invalid.status).not.toBe(0);
    for (const name of [
      "private-user",
      "shared",
      "ports",
      "cycles",
      "user-independent-of-auth",
    ])
      expect(invalid.stdout + invalid.stderr).toContain(name);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 20000);
