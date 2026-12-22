import type { DatabaseSession } from "../../../infra/database/database.js";

export class GlucoseStreamAdvanceRepository {
  constructor(private readonly db: Pick<DatabaseSession, "glucoseStream">) {}

  async execute(ownerId: string): Promise<bigint> {
    const stream = await this.db.glucoseStream.update({
      where: { ownerId },
      data: { revision: { increment: 1 } },
      select: { revision: true },
    });
    return stream.revision;
  }
}
