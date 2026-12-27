import { generateKeyPairSync } from "node:crypto";

export function ephemeralKeys() {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  return {
    privateKey,
    env: {
      EYVO_AUTH_ISSUER: "eyvo-test",
      EYVO_AUTH_AUDIENCE: "eyvo-test-api",
      EYVO_AUTH_ACTIVE_KID: "test-key",
      EYVO_AUTH_PRIVATE_KEY: privateKey
        .export({ format: "der", type: "pkcs8" })
        .toString("base64url"),
      EYVO_AUTH_PUBLIC_KEYS: JSON.stringify({
        "test-key": publicKey
          .export({ format: "der", type: "spki" })
          .toString("base64url"),
      }),
    },
  };
}
