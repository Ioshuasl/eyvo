import {
  databaseOperation,
  type DatabaseSession,
} from "../../../infra/database/database.js";

export class GlucoseSourceShowRepository {
  constructor(private readonly db: Pick<DatabaseSession, "glucoseSource">) {}

  /** True when the owner has this xDrip source, however old it is. */
  async execute(ownerId: string, sourceId: string): Promise<boolean> {
    const source = await databaseOperation(() =>
      this.db.glucoseSource.findFirst({
        where: { id: sourceId, ownerId, kind: "xdrip" },
        select: { id: true },
      }),
    );
    return source !== null;
  }
}
