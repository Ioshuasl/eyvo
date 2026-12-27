import { createHmac, timingSafeEqual } from "node:crypto";

function mac(secret: Buffer, payload: string): Buffer {
  return createHmac("sha256", secret).update(payload).digest();
}

export function signPayload(secret: Buffer, value: unknown): string {
  const payload = Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${payload}.${mac(secret, payload).toString("base64url")}`;
}

/** Returns undefined unless the token carries a valid MAC for this secret. */
export function openPayload(secret: Buffer, token: string): unknown {
  const match = /^([A-Za-z0-9_-]{1,400})\.([A-Za-z0-9_-]{43})$/.exec(token);
  const payload = match?.[1];
  const signature = match?.[2];
  if (!payload || !signature) return undefined;
  const received = Buffer.from(signature, "base64url");
  if (
    received.toString("base64url") !== signature ||
    !timingSafeEqual(received, mac(secret, payload))
  ) {
    return undefined;
  }
  // The payload is only decoded after verifying a MAC emitted by this process.
  return JSON.parse(Buffer.from(payload, "base64url").toString());
}
