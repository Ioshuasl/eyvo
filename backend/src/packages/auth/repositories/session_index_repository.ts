import {
  databaseOperation,
  type DatabaseSession,
} from "../../../infra/database/database.js";
import type { ListedSession, SessionPosition } from "../ports/session_page.js";

export class SessionIndexRepository {
  constructor(private readonly db: Pick<DatabaseSession, "session">) {}

  execute(
    userId: string,
    now: Date,
    take: number,
    after: SessionPosition | null,
  ): Promise<ListedSession[]> {
    return databaseOperation(() =>
      this.db.session.findMany({
        where: {
          userId,
          revokedAt: null,
          expiresAt: { gt: now },
          ...(after && {
            OR: [
              { createdAt: { lt: after.createdAt } },
              { createdAt: after.createdAt, id: { lt: after.id } },
            ],
          }),
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take,
        select: { id: true, createdAt: true, expiresAt: true },
      }),
    );
  }
}
