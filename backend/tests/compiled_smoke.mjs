import assert from "node:assert/strict";
import { start } from "../dist/src/server.js";
import { ephemeralKeys } from "./fixtures/ephemeral_keys.mjs";

const { server, shutdown } = await start({
  ...ephemeralKeys().env,
  NODE_ENV: "test",
  DATABASE_URL: "postgresql://localhost/synthetic",
  PORT: "0",
});
try {
  const address = server.address();
  assert(address && typeof address !== "string");
  const endpoint = `http://127.0.0.1:${address.port}/api/v1`;
  const live = await globalThis.fetch(`${endpoint}/health/live`);
  assert.equal(live.status, 200);
  await live.arrayBuffer();
  const profile = await globalThis.fetch(`${endpoint}/users/me`);
  assert.equal(profile.status, 401);
  assert.equal(profile.headers.get("www-authenticate"), "Bearer");
  assert.equal((await profile.json()).code, "UNAUTHENTICATED");
} finally {
  await shutdown();
}
assert.equal(server.listening, false);
