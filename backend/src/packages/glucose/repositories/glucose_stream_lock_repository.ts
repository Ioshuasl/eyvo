import type { DatabaseSession } from "../../../infra/database/database.js";

export class GlucoseStreamLockRepository {
  constructor(private readonly db: Pick<DatabaseSession, "$queryRaw">) {}

  async execute(ownerId: string, now: Date): Promise<string> {
    // The no-op update locks an existing row; a concurrent insert waits here.
    const [stream] = await this.db.$queryRaw<{ id: string }[]>`
      INSERT INTO glucose_streams (owner_id, created_at)
      VALUES (${ownerId}::uuid, ${now})
      ON CONFLICT (owner_id) DO UPDATE SET owner_id = EXCLUDED.owner_id
      RETURNING id
    `;
    if (!stream) throw new Error("Stream lock returned no row");
    return stream.id;
  }
}
