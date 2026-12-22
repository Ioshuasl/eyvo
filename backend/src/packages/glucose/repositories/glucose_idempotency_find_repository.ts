import type { DatabaseSession } from "../../../infra/database/database.js";
import type {
  IdempotencyRecord,
  IdempotencyScope,
} from "../ports/glucose_write.js";

export class GlucoseIdempotencyFindRepository {
  constructor(
    private readonly db: Pick<DatabaseSession, "glucoseIdempotencyKey">,
  ) {}

  execute(scope: IdempotencyScope): Promise<IdempotencyRecord | null> {
    return this.db.glucoseIdempotencyKey.findUnique({
      where: { actorId_ownerId_operation_key: scope },
      select: { bodyHash: true, readingId: true, expiresAt: true },
    });
  }
}
