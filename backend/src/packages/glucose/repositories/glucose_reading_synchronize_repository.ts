import {
  databaseOperation,
  type DatabaseSession,
} from "../../../infra/database/database.js";
import {
  readingSelection,
  toReading,
} from "../mappers/glucose_reading_mapper.js";
import type { RevisedReading, RevisionRange } from "../ports/glucose_sync.js";

export class GlucoseReadingSynchronizeRepository {
  constructor(private readonly db: Pick<DatabaseSession, "glucoseReading">) {}

  async execute(
    ownerId: string,
    { after, ceiling }: RevisionRange,
    take: number,
  ): Promise<RevisedReading[]> {
    const rows = await databaseOperation(() =>
      this.db.glucoseReading.findMany({
        where: { ownerId, revision: { gt: after, lte: ceiling } },
        orderBy: { revision: "asc" },
        take,
        select: { ...readingSelection, revision: true },
      }),
    );
    return rows.map(({ revision, ...row }) => ({
      reading: toReading(row),
      revision,
    }));
  }
}
