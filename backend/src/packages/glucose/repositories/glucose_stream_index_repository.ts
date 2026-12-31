import {
  databaseOperation,
  type DatabaseSession,
} from "../../../infra/database/database.js";
import type { StreamState } from "../ports/glucose_subscription.js";

export class GlucoseStreamIndexRepository {
  constructor(private readonly db: Pick<DatabaseSession, "glucoseStream">) {}

  /** Owners that never stored a reading may have no stream yet. */
  execute(ownerIds: readonly string[]): Promise<StreamState[]> {
    return databaseOperation(() =>
      this.db.glucoseStream.findMany({
        where: { ownerId: { in: [...ownerIds] } },
        select: { id: true, ownerId: true },
      }),
    );
  }
}
