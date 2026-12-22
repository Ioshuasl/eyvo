import {
  databaseOperation,
  type DatabaseSession,
} from "../../../infra/database/database.js";
import {
  readingSelection,
  toReading,
} from "../mappers/glucose_reading_mapper.js";
import type { GlucoseReading } from "../models/glucose_reading.js";
import type { CursorScope, ReadingPosition } from "../ports/glucose_page.js";

export class GlucoseReadingIndexRepository {
  constructor(private readonly db: Pick<DatabaseSession, "glucoseReading">) {}

  async execute(
    { ownerId, from, to }: CursorScope,
    take: number,
    after: ReadingPosition | null,
  ): Promise<GlucoseReading[]> {
    const rows = await databaseOperation(() =>
      this.db.glucoseReading.findMany({
        where: {
          ownerId,
          measuredAt: { ...(from && { gte: from }), ...(to && { lt: to }) },
          ...(after && {
            OR: [
              { measuredAt: { lt: after.measuredAt } },
              { measuredAt: after.measuredAt, id: { lt: after.id } },
            ],
          }),
        },
        orderBy: [{ measuredAt: "desc" }, { id: "desc" }],
        take,
        select: readingSelection,
      }),
    );
    return rows.map(toReading);
  }
}
