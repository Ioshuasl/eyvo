import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { UUID } from "../../../shared/identifiers/uuid.js";
import type { SessionCursor, SessionPosition } from "../ports/session_page.js";

const CURSOR_TTL_MS = 15 * 60 * 1000;
const cursorPayload = z.tuple([
  z.literal("active"),
  z.string().regex(UUID),
  z.number().int(),
  z.string().regex(UUID),
  z.iso.datetime({ precision: 3 }),
  z.number().int(),
]);

export class SignedSessionCursor implements SessionCursor {
  constructor(private readonly secret: Buffer) {}

  encode(
    position: SessionPosition,
    userId: string,
    limit: number,
    now: Date,
  ): string {
    const payload = Buffer.from(
      JSON.stringify([
        "active",
        userId,
        limit,
        position.id,
        position.createdAt.toISOString(),
        now.getTime() + CURSOR_TTL_MS,
      ]),
    ).toString("base64url");
    return `${payload}.${this.sign(payload).toString("base64url")}`;
  }

  decode(
    cursor: string,
    userId: string,
    limit: number,
    now: Date,
  ): SessionPosition | null {
    const match = /^([A-Za-z0-9_-]{1,400})\.([A-Za-z0-9_-]{43})$/.exec(cursor);
    const payload = match?.[1];
    const signature = match?.[2];
    if (!payload || !signature) return null;
    const mac = Buffer.from(signature, "base64url");
    if (
      mac.toString("base64url") !== signature ||
      !timingSafeEqual(mac, this.sign(payload))
    ) {
      return null;
    }
    // The payload is only decoded after verifying a MAC emitted by this process.
    const result = cursorPayload.safeParse(
      JSON.parse(Buffer.from(payload, "base64url").toString()),
    );
    if (!result.success) return null;
    const [, owner, pageLimit, id, createdAt, expiry] = result.data;
    if (owner !== userId || pageLimit !== limit || expiry <= now.getTime())
      return null;
    return { id, createdAt: new Date(createdAt) };
  }

  private sign(payload: string): Buffer {
    return createHmac("sha256", this.secret).update(payload).digest();
  }
}
