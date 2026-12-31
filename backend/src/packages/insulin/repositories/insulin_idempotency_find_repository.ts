import type { DatabaseSession } from "../../../infra/database/database.js";
import type {
  IdempotencyRecord,
  IdempotencyScope,
} from "../ports/insulin_write.js";

export class InsulinIdempotencyFindRepository {
  constructor(
    private readonly db: Pick<DatabaseSession, "insulinIdempotencyKey">,
  ) {}

  execute(scope: IdempotencyScope): Promise<IdempotencyRecord | null> {
    return this.db.insulinIdempotencyKey.findUnique({
      where: { actorId_ownerId_operation_key: scope },
      select: { bodyHash: true, administrationId: true, expiresAt: true },
    });
  }
}
