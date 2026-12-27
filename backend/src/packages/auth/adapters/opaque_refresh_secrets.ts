import { createHash, randomBytes } from "node:crypto";
import type { RefreshSecrets } from "../ports/refresh_secrets.js";

// With 32 bytes, the final base64url character has two zero pad bits.
export const REFRESH_FORMAT = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;

function digestBytes(bytes: Buffer): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(createHash("sha256").update(bytes).digest());
}

export const opaqueRefreshSecrets: RefreshSecrets = {
  issue() {
    const bytes = randomBytes(32);
    return { value: bytes.toString("base64url"), digest: digestBytes(bytes) };
  },
  digest(value) {
    if (!REFRESH_FORMAT.test(value)) return null;
    return digestBytes(Buffer.from(value, "base64url"));
  },
};
