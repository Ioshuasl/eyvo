import type { DatabaseSession } from "../../../infra/database/database.js";

export class GlucoseStreamAdvanceRepository {
  constructor(private readonly db: Pick<DatabaseSession, "glucoseStream">) {}

  /** Reserves `count` revisions and returns the last one. */
  async execute(ownerId: string, count: number): Promise<bigint> {
    const stream = await this.db.glucoseStream.update({
      where: { ownerId },
      data: { revision: { increment: count } },
      select: { revision: true },
    });
    return stream.revision;
  }
}
