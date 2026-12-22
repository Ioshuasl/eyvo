import type { DatabaseSession } from "../../../infra/database/database.js";

const MANUAL = { kind: "manual", sourceKey: "manual" } as const;

export class GlucoseSourceEnsureRepository {
  constructor(private readonly db: Pick<DatabaseSession, "glucoseSource">) {}

  async execute(ownerId: string, now: Date): Promise<string> {
    const source = await this.db.glucoseSource.upsert({
      where: { ownerId_kind_sourceKey: { ownerId, ...MANUAL } },
      create: { ownerId, ...MANUAL, createdAt: now },
      update: {},
      select: { id: true },
    });
    return source.id;
  }
}
