import { generateKeyPairSync, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const kid = randomUUID();
const signing = privateKey.export({ format: "der", type: "pkcs8" });
const verify = publicKey.export({ format: "der", type: "spki" });
const destination = new URL("../.env.auth.local", import.meta.url);

writeFileSync(
  destination,
  [
    `EYVO_AUTH_ACTIVE_KID=${kid}`,
    `EYVO_AUTH_PRIVATE_KEY=${signing.toString("base64url")}`,
    `EYVO_AUTH_PUBLIC_KEYS='${JSON.stringify({ [kid]: verify.toString("base64url") })}'`,
    "",
  ].join("\n"),
  { flag: "wx", mode: 0o600 },
);
