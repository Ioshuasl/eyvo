import type { DatabaseSession } from "../../../infra/database/database.js";
import type { ConflictingMeasurement } from "../ports/glucose_ingest.js";

export class GlucoseConflictCreateRepository {
  constructor(
    private readonly db: Pick<DatabaseSession, "glucoseIngestConflict">,
  ) {}

  /** A resent divergent content is recorded once. */
  async execute(conflicts: readonly ConflictingMeasurement[]): Promise<void> {
    await this.db.glucoseIngestConflict.createMany({
      data: conflicts.map(({ measuredAt: _instant, ...conflict }) => ({
        ...conflict,
        createdAt: conflict.receivedAt,
      })),
      skipDuplicates: true,
    });
  }
}
