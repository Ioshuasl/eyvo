import type { KeyObject } from "node:crypto";

export function ephemeralKeys(): {
  privateKey: KeyObject;
  env: Readonly<
    Record<
      | "EYVO_AUTH_ISSUER"
      | "EYVO_AUTH_AUDIENCE"
      | "EYVO_AUTH_ACTIVE_KID"
      | "EYVO_AUTH_PRIVATE_KEY"
      | "EYVO_AUTH_PUBLIC_KEYS",
      string
    >
  >;
};
