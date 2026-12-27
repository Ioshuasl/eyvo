import { createHash, randomBytes } from "node:crypto";
import type { CredentialSecrets } from "../ports/glucose_credential.js";

const sha256 = (value: string) =>
  Uint8Array.from(createHash("sha256").update(value).digest());

/**
 * The xDrip protocol sends SHA-1(secret) in every request, so that digest is a
 * bearer token. Only its SHA-256 is stored. The secret has 256 bits of entropy.
 */
export const credentialSecrets: CredentialSecrets = {
  issue() {
    const secret = randomBytes(32).toString("base64url");
    const header = createHash("sha1").update(secret).digest("hex");
    return { secret, tokenHash: sha256(header) };
  },
  digest(header) {
    return /^[0-9a-f]{40}$/i.test(header) ? sha256(header.toLowerCase()) : null;
  },
};
