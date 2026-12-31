import type { Clock } from "../../../shared/types/clock.js";
import {
  administrationDigest,
  presentAdministration,
  type InsulinAdministrationEntry,
} from "../models/insulin_administration.js";
import type {
  IdempotencyScope,
  InsulinTransaction,
} from "../ports/insulin_write.js";

const KEY_RETENTION_MS = 24 * 60 * 60 * 1000;

export type InsulinCreateResult =
  | {
      status: "stored";
      administration: ReturnType<typeof presentAdministration>;
    }
  | { status: "key_reused" }
  | { status: "external_id_conflict" }
  | { status: "not_yet_administered" };

export class InsulinCreateService {
  constructor(
    private readonly transaction: InsulinTransaction,
    private readonly clock: Clock,
  ) {}

  execute(
    ownerId: string,
    key: string,
    entry: InsulinAdministrationEntry,
  ): Promise<InsulinCreateResult> {
    const scope: IdempotencyScope = {
      actorId: ownerId,
      ownerId,
      operation: "insulin_administration.create",
      key,
    };
    const digest = administrationDigest(entry);
    return this.transaction(async (work) => {
      await work.lockOwner(ownerId);
      const now = this.clock();
      const known = await work.findKey(scope);
      if (known && known.expiresAt > now) {
        if (!digest.equals(known.bodyHash)) return { status: "key_reused" };
        const original = await work.showAdministration(
          ownerId,
          known.administrationId,
        );
        return {
          status: "stored",
          administration: presentAdministration(original),
        };
      }
      const existing = await work.findAdministration(ownerId, entry.externalId);
      if (existing && !digest.equals(administrationDigest(existing))) {
        return { status: "external_id_conflict" };
      }
      // A future instant is an intention, not an effective administration.
      if (!existing && entry.administeredAt > now) {
        return { status: "not_yet_administered" };
      }
      const administration =
        existing ??
        (await work.createAdministration({
          ...entry,
          ownerId,
          actorId: ownerId,
          createdAt: now,
        }));
      await work.saveKey(
        scope,
        {
          bodyHash: digest,
          administrationId: administration.id,
          expiresAt: new Date(now.getTime() + KEY_RETENTION_MS),
        },
        now,
      );
      return {
        status: "stored",
        administration: presentAdministration(administration),
      };
    });
  }
}
