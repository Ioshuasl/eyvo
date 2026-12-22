import type { DatabaseSession } from "../../../infra/database/database.js";
import {
  readingSelection,
  toReading,
} from "../mappers/glucose_reading_mapper.js";
import type { GlucoseReading } from "../models/glucose_reading.js";

export class GlucoseReadingShowRepository {
  constructor(private readonly db: Pick<DatabaseSession, "glucoseReading">) {}

  async execute(ownerId: string, id: string): Promise<GlucoseReading> {
    return toReading(
      await this.db.glucoseReading.findFirstOrThrow({
        where: { id, ownerId },
        select: readingSelection,
      }),
    );
  }
}
