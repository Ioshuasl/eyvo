import { z } from "zod";
import { UUID } from "../../../shared/identifiers/uuid.js";
import {
  openPayload,
  signPayload,
} from "../../../shared/pagination/signed_payload.js";
import type {
  CursorScope,
  GlucoseCursor,
  ReadingPosition,
} from "../ports/glucose_page.js";

const CURSOR_TTL_MS = 15 * 60 * 1000;
const instant = z.iso.datetime({ precision: 3 });
const cursorPayload = z.tuple([
  z.literal("glucose"),
  z.string().regex(UUID),
  z.number().int(),
  instant.nullable(),
  instant.nullable(),
  z.string().regex(UUID),
  instant,
  z.number().int(),
]);

export class SignedGlucoseCursor implements GlucoseCursor {
  constructor(private readonly secret: Buffer) {}

  encode(position: ReadingPosition, scope: CursorScope, now: Date): string {
    return signPayload(this.secret, [
      "glucose",
      scope.ownerId,
      scope.limit,
      scope.from?.toISOString() ?? null,
      scope.to?.toISOString() ?? null,
      position.id,
      position.measuredAt.toISOString(),
      now.getTime() + CURSOR_TTL_MS,
    ]);
  }

  decode(
    cursor: string,
    scope: CursorScope,
    now: Date,
  ): ReadingPosition | null {
    const result = cursorPayload.safeParse(openPayload(this.secret, cursor));
    if (!result.success) return null;
    const [, owner, limit, from, to, id, measuredAt, expiry] = result.data;
    if (
      owner !== scope.ownerId ||
      limit !== scope.limit ||
      from !== (scope.from?.toISOString() ?? null) ||
      to !== (scope.to?.toISOString() ?? null) ||
      expiry <= now.getTime()
    ) {
      return null;
    }
    return { id, measuredAt: new Date(measuredAt) };
  }
}
