import type { DatabaseSession } from "../../../infra/database/database.js";
import type { ImportedReading } from "../ports/glucose_ingest.js";

export class GlucoseReadingImportRepository {
  constructor(private readonly db: Pick<DatabaseSession, "glucoseReading">) {}

  async execute(readings: readonly ImportedReading[]): Promise<void> {
    await this.db.glucoseReading.createMany({
      data: readings.map((reading) => ({
        ...reading,
        createdAt: reading.receivedAt,
      })),
    });
  }
}
