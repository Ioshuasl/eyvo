import type { DatabaseSession } from "../../../infra/database/database.js";
import type { StoredContent } from "../ports/glucose_ingest.js";

export class GlucoseReadingMatchRepository {
  constructor(private readonly db: Pick<DatabaseSession, "glucoseReading">) {}

  /** The source id already belongs to the authenticated owner. */
  async execute(
    sourceId: string,
    externalIds: readonly string[],
  ): Promise<StoredContent[]> {
    const rows = await this.db.glucoseReading.findMany({
      where: { sourceId, externalId: { in: [...externalIds] } },
      select: { externalId: true, value: true, unit: true },
    });
    return rows.map((row) => ({ ...row, value: row.value.toFixed() }));
  }
}
