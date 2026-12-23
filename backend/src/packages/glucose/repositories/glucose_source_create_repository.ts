import { randomUUID } from "node:crypto";
import type { DatabaseSession } from "../../../infra/database/database.js";

export class GlucoseSourceCreateRepository {
  constructor(private readonly db: Pick<DatabaseSession, "glucoseSource">) {}

  async execute(ownerId: string, now: Date): Promise<string> {
    const source = await this.db.glucoseSource.create({
      data: { ownerId, kind: "xdrip", sourceKey: randomUUID(), createdAt: now },
      select: { id: true },
    });
    return source.id;
  }
}
