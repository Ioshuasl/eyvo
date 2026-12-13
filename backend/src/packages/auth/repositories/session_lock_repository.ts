import type { DatabaseSession } from "../../../infra/database/database.js";
import type { Session } from "../models/session.js";

export class SessionLockRepository {
  constructor(private readonly db: Pick<DatabaseSession, "$queryRaw">) {}

  async execute(
    sessionId: string,
    userId: string | null,
  ): Promise<Session | null> {
    const [session] = await this.db.$queryRaw<Session[]>`
      SELECT id, user_id AS "userId", created_at AS "createdAt",
             expires_at AS "expiresAt", revoked_at AS "revokedAt"
      FROM sessions
      WHERE id = ${sessionId}::uuid
        AND (${userId}::uuid IS NULL OR user_id = ${userId}::uuid)
      FOR UPDATE
    `;
    return session ?? null;
  }
}
