import { createHash } from "node:crypto";
import { z } from "zod";
import { UUID } from "../../../shared/identifiers/uuid.js";
import {
  openPayload,
  signPayload,
} from "../../../shared/pagination/signed_payload.js";
import type { FoodCursor, FoodCursorScope } from "../ports/food_read.js";

const CURSOR_TTL_MS = 15 * 60 * 1000;
const cursorPayload = z.tuple([
  z.literal("nutrition"),
  z.string(),
  z.string().regex(UUID),
  z.number().int(),
]);

/** A digest, so a long search neither grows the cursor nor is exposed by it. */
function scopeDigest(scope: FoodCursorScope): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        scope.userId,
        scope.limit,
        scope.search,
        scope.category,
        scope.sourceId,
      ]),
    )
    .digest("base64url");
}

export class SignedFoodCursor implements FoodCursor {
  constructor(private readonly secret: Buffer) {}

  encode(foodId: string, scope: FoodCursorScope, now: Date): string {
    return signPayload(this.secret, [
      "nutrition",
      scopeDigest(scope),
      foodId,
      now.getTime() + CURSOR_TTL_MS,
    ]);
  }

  decode(cursor: string, scope: FoodCursorScope, now: Date): string | null {
    const result = cursorPayload.safeParse(openPayload(this.secret, cursor));
    if (!result.success) return null;
    const [, digest, foodId, expiry] = result.data;
    if (digest !== scopeDigest(scope) || expiry <= now.getTime()) return null;
    return foodId;
  }
}
