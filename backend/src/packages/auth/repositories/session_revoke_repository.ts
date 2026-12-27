import type { DatabaseSession } from "../../../infra/database/database.js";
import type { AuthenticatedSubject } from "../../../shared/types/authenticated_subject.js";

export class SessionRevokeRepository {
  constructor(private readonly db: Pick<DatabaseSession, "session">) {}

  async execute(
    { userId, sessionId }: AuthenticatedSubject,
    revokedAt: Date,
  ): Promise<void> {
    const { count } = await this.db.session.updateMany({
      where: { id: sessionId, userId, revokedAt: null },
      data: { revokedAt },
    });
    if (count !== 1)
      throw new Error("Session revocation lost its session lock");
  }
}
