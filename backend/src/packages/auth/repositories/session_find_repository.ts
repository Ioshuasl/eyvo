import {
  databaseOperation,
  type DatabaseSession,
} from "../../../infra/database/database.js";
import type { AuthenticatedSubject } from "../../../shared/types/authenticated_subject.js";
import type { Session } from "../models/session.js";

export class SessionFindRepository {
  constructor(private readonly db: Pick<DatabaseSession, "session">) {}

  execute({
    userId,
    sessionId,
  }: AuthenticatedSubject): Promise<Session | null> {
    return databaseOperation(() =>
      this.db.session.findUnique({ where: { id: sessionId, userId } }),
    );
  }
}
