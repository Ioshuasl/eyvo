import type { DatabaseSession } from "../../../infra/database/database.js";
import {
  readingSelection,
  toReading,
} from "../mappers/glucose_reading_mapper.js";
import type { GlucoseReading } from "../models/glucose_reading.js";

export class GlucoseReadingFindRepository {
  constructor(private readonly db: Pick<DatabaseSession, "glucoseReading">) {}

  /** The source id already belongs to the authenticated owner. */
  async execute(
    sourceId: string,
    externalId: string,
  ): Promise<GlucoseReading | null> {
    const row = await this.db.glucoseReading.findUnique({
      where: { sourceId_externalId: { sourceId, externalId } },
      select: readingSelection,
    });
    return row && toReading(row);
  }
}
