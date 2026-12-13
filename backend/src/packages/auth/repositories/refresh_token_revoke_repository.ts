import type { DatabaseSession } from "../../../infra/database/database.js";
import type { AuthenticatedSubject } from "../../../shared/types/authenticated_subject.js";

export class RefreshTokenRevokeRepository {
  constructor(private readonly db: Pick<DatabaseSession, "$executeRaw">) {}

  async execute(
    { userId, sessionId }: AuthenticatedSubject,
    now: Date,
  ): Promise<void> {
    await this.db.$executeRaw`
      UPDATE refresh_tokens AS token
      SET revoked_at = GREATEST(${now}::timestamptz, token.created_at)
      FROM sessions AS s
      WHERE s.id = ${sessionId}::uuid AND s.user_id = ${userId}::uuid
        AND token.session_id = s.id AND token.used_at IS NULL
        AND token.revoked_at IS NULL
    `;
  }
}
