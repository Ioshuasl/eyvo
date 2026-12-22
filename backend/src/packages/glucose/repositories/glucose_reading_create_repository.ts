import type { DatabaseSession } from "../../../infra/database/database.js";
import {
  readingSelection,
  toReading,
} from "../mappers/glucose_reading_mapper.js";
import type { GlucoseReading } from "../models/glucose_reading.js";
import type { NewReading } from "../ports/glucose_write.js";

export class GlucoseReadingCreateRepository {
  constructor(private readonly db: Pick<DatabaseSession, "glucoseReading">) {}

  async execute({ now, ...reading }: NewReading): Promise<GlucoseReading> {
    return toReading(
      await this.db.glucoseReading.create({
        data: { ...reading, receivedAt: now, createdAt: now },
        select: readingSelection,
      }),
    );
  }
}
