import {
  databaseOperation,
  type DatabaseSession,
} from "../../../infra/database/database.js";

export class GlucoseStreamShowRepository {
  constructor(private readonly db: Pick<DatabaseSession, "glucoseStream">) {}

  /** Current revision of the owner's stream; zero before its first change. */
  async execute(ownerId: string): Promise<bigint> {
    const stream = await databaseOperation(() =>
      this.db.glucoseStream.findUnique({
        where: { ownerId },
        select: { revision: true },
      }),
    );
    return stream?.revision ?? 0n;
  }
}
