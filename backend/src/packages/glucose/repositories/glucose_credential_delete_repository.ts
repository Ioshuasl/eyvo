import type { DatabaseSession } from "../../../infra/database/database.js";

export class GlucoseCredentialDeleteRepository {
  constructor(private readonly db: Pick<DatabaseSession, "$queryRaw">) {}

  /** Revokes, keeping the row. Null when none was active. */
  async execute(
    ownerId: string,
    sourceId: string,
    now: Date,
  ): Promise<string | null> {
    // At most one row: the partial unique index allows one active per source.
    // A clock behind the one that issued the credential must not keep it active.
    const [revoked] = await this.db.$queryRaw<{ id: string }[]>`
      UPDATE glucose_source_credentials
      SET revoked_at = GREATEST(${now}, created_at)
      WHERE owner_id = ${ownerId}::uuid
        AND source_id = ${sourceId}::uuid
        AND revoked_at IS NULL
      RETURNING id
    `;
    return revoked?.id ?? null;
  }
}
