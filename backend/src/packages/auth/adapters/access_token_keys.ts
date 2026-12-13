import { createPrivateKey, createPublicKey, type KeyObject } from "node:crypto";
import { z } from "zod";

const keyId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const encodedKey = z.string().regex(/^[A-Za-z0-9_-]{1,8192}$/);
const configuration = z.object({
  EYVO_AUTH_ISSUER: z.string().trim().min(1).max(256),
  EYVO_AUTH_AUDIENCE: z.string().trim().min(1).max(256),
  EYVO_AUTH_ACTIVE_KID: keyId,
  EYVO_AUTH_PRIVATE_KEY: encodedKey,
  EYVO_AUTH_PUBLIC_KEYS: z.string().min(1).max(65536),
});

function requireRsa(key: KeyObject): void {
  if (
    key.asymmetricKeyType !== "rsa" ||
    (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048
  ) {
    throw new Error("Invalid RSA key");
  }
}

export interface AccessTokenKeys {
  readonly issuer: string;
  readonly audience: string;
  readonly kid: string;
  readonly privateKey: KeyObject;
  readonly publicKeys: ReadonlyMap<string, KeyObject>;
}

export function readAccessTokenKeys(input: NodeJS.ProcessEnv): AccessTokenKeys {
  const result = configuration.safeParse(input);
  if (!result.success) {
    throw new Error(
      "Invalid configuration: " +
        result.error.issues.map((issue) => issue.path.join(".")).join(", "),
    );
  }
  const config = result.data;
  try {
    const kid = config.EYVO_AUTH_ACTIVE_KID;
    const privateKey = createPrivateKey({
      key: Buffer.from(config.EYVO_AUTH_PRIVATE_KEY, "base64url"),
      format: "der",
      type: "pkcs8",
    });
    requireRsa(privateKey);
    const keySet = z
      .record(keyId, encodedKey)
      .parse(JSON.parse(config.EYVO_AUTH_PUBLIC_KEYS));
    const publicKeys = new Map<string, KeyObject>();
    for (const [id, encoded] of Object.entries(keySet)) {
      const key = createPublicKey({
        key: Buffer.from(encoded, "base64url"),
        format: "der",
        type: "spki",
      });
      requireRsa(key);
      publicKeys.set(id, key);
    }
    const active = publicKeys.get(kid);
    if (!active?.equals(createPublicKey(privateKey))) {
      throw new Error("Unmatched active key");
    }
    return {
      issuer: config.EYVO_AUTH_ISSUER,
      audience: config.EYVO_AUTH_AUDIENCE,
      kid,
      privateKey,
      publicKeys,
    };
  } catch {
    throw new Error(
      "Invalid configuration: EYVO_AUTH_PRIVATE_KEY, EYVO_AUTH_PUBLIC_KEYS or EYVO_AUTH_ACTIVE_KID",
    );
  }
}
