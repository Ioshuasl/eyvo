import type { DatabaseSession } from "../../../infra/database/database.js";
import type {
  IdempotencyRecord,
  IdempotencyScope,
} from "../ports/insulin_write.js";

export class InsulinIdempotencySaveRepository {
  constructor(
    private readonly db: Pick<DatabaseSession, "insulinIdempotencyKey">,
  ) {}

  /** Creates the reference, or replaces one whose retention has ended. */
  async execute(
    scope: IdempotencyScope,
    record: IdempotencyRecord,
    now: Date,
  ): Promise<void> {
    const data = {
      bodyHash: Uint8Array.from(record.bodyHash),
      administrationId: record.administrationId,
      expiresAt: record.expiresAt,
      createdAt: now,
    };
    await this.db.insulinIdempotencyKey.upsert({
      where: { actorId_ownerId_operation_key: scope },
      create: { ...scope, ...data },
      update: data,
      select: { id: true },
    });
  }
}
