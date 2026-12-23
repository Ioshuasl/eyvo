import type { DatabaseSession } from "../../../infra/database/database.js";

export class GlucoseCredentialDeleteRepository {
  constructor(
    private readonly db: Pick<DatabaseSession, "glucoseSourceCredential">,
  ) {}

  /** Revokes, keeping the row. False when none was active. */
  async execute(
    ownerId: string,
    sourceId: string,
    now: Date,
  ): Promise<boolean> {
    const { count } = await this.db.glucoseSourceCredential.updateMany({
      where: { ownerId, sourceId, revokedAt: null },
      data: { revokedAt: now },
    });
    return count > 0;
  }
}
