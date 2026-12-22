import { z } from "zod";
import { UUID } from "../../../shared/identifiers/uuid.js";
import {
  openPayload,
  signPayload,
} from "../../../shared/pagination/signed_payload.js";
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
    return signPayload(this.secret, [
      "active",
      userId,
      limit,
      position.id,
      position.createdAt.toISOString(),
      now.getTime() + CURSOR_TTL_MS,
    ]);
  }

  decode(
    cursor: string,
    userId: string,
    limit: number,
    now: Date,
  ): SessionPosition | null {
    const result = cursorPayload.safeParse(openPayload(this.secret, cursor));
    if (!result.success) return null;
    const [, owner, pageLimit, id, createdAt, expiry] = result.data;
    if (owner !== userId || pageLimit !== limit || expiry <= now.getTime())
      return null;
    return { id, createdAt: new Date(createdAt) };
  }
}
