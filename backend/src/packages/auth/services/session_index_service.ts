import type { AuthenticatedSubject } from "../../../shared/types/authenticated_subject.js";
import type { Clock } from "../../../shared/types/clock.js";
import type {
  ListedSession,
  SessionCursor,
  SessionPosition,
} from "../ports/session_page.js";

export class SessionIndexService {
  constructor(
    private readonly index: (
      userId: string,
      now: Date,
      take: number,
      after: SessionPosition | null,
    ) => Promise<ListedSession[]>,
    private readonly cursors: SessionCursor,
    private readonly clock: Clock,
  ) {}

  async execute(subject: AuthenticatedSubject, limit: number, cursor?: string) {
    const now = this.clock();
    const after = cursor
      ? this.cursors.decode(cursor, subject.userId, limit, now)
      : null;
    if (cursor && !after) return null;
    const sessions = await this.index(subject.userId, now, limit + 1, after);
    const page = sessions.slice(0, limit);
    const last = page.at(-1);
    return {
      items: page.map((session) => ({
        id: session.id,
        createdAt: session.createdAt.toISOString(),
        expiresAt: session.expiresAt.toISOString(),
        current: session.id === subject.sessionId,
      })),
      nextCursor:
        last && sessions.length > limit
          ? this.cursors.encode(last, subject.userId, limit, now)
          : null,
    };
  }
}
