import type { DatabaseSession } from "../../../infra/database/database.js";
import type {
  IdempotencyRecord,
  IdempotencyScope,
} from "../ports/glucose_write.js";

export class GlucoseIdempotencySaveRepository {
  constructor(
    private readonly db: Pick<DatabaseSession, "glucoseIdempotencyKey">,
  ) {}

  /** Creates the reference, or replaces one whose retention has ended. */
  async execute(
    scope: IdempotencyScope,
    record: IdempotencyRecord,
    now: Date,
  ): Promise<void> {
    const data = {
      bodyHash: Uint8Array.from(record.bodyHash),
      readingId: record.readingId,
      expiresAt: record.expiresAt,
      createdAt: now,
    };
    await this.db.glucoseIdempotencyKey.upsert({
      where: { actorId_ownerId_operation_key: scope },
      create: { ...scope, ...data },
      update: data,
      select: { id: true },
    });
  }
}
