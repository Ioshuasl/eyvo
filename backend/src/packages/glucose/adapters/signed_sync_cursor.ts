import { z } from "zod";
import { UUID } from "../../../shared/identifiers/uuid.js";
import {
  openPayload,
  signPayload,
} from "../../../shared/pagination/signed_payload.js";
import type {
  SyncCursor,
  SyncPosition,
  SyncScope,
} from "../ports/glucose_sync.js";

const CURSOR_TTL_MS = 24 * 60 * 60 * 1000;
const DOMAIN = "glucose-sync";
const VERSION = 1;
const revision = z.string().regex(/^(?:0|[1-9][0-9]{0,18})$/);
const cursorPayload = z.tuple([
  z.literal(DOMAIN),
  z.literal(VERSION),
  z.string().regex(UUID),
  z.number().int(),
  revision,
  revision.nullable(),
  z.number().int(),
]);

/** The secret lives in the process: a restart invalidates every cursor. */
export class SignedSyncCursor implements SyncCursor {
  constructor(private readonly secret: Buffer) {}

  encode(position: SyncPosition, scope: SyncScope, now: Date): string {
    return signPayload(this.secret, [
      DOMAIN,
      VERSION,
      scope.ownerId,
      scope.limit,
      position.after.toString(),
      position.ceiling?.toString() ?? null,
      now.getTime() + CURSOR_TTL_MS,
    ]);
  }

  decode(cursor: string, scope: SyncScope, now: Date): SyncPosition | null {
    const result = cursorPayload.safeParse(openPayload(this.secret, cursor));
    if (!result.success) return null;
    const [, , owner, limit, after, ceiling, expiry] = result.data;
    if (
      owner !== scope.ownerId ||
      limit !== scope.limit ||
      expiry <= now.getTime()
    ) {
      return null;
    }
    return {
      after: BigInt(after),
      ceiling: ceiling === null ? null : BigInt(ceiling),
    };
  }
}
