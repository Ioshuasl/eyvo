import type { DatabaseSession } from "../../../infra/database/database.js";

export class GlucoseCredentialDeleteRepository {
  constructor(
    private readonly db: Pick<DatabaseSession, "glucoseSourceCredential">,
  ) {}

  /** Revokes, keeping the row. Null when none was active. */
  async execute(
    ownerId: string,
    sourceId: string,
    now: Date,
  ): Promise<string | null> {
    // At most one row: the partial unique index allows one active per source.
    const [revoked] = await this.db.glucoseSourceCredential.updateManyAndReturn(
      {
        where: { ownerId, sourceId, revokedAt: null },
        data: { revokedAt: now },
        select: { id: true },
      },
    );
    return revoked?.id ?? null;
  }
}
