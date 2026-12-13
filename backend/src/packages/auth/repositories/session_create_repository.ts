import type { DatabaseSession } from "../../../infra/database/database.js";
import type { Session } from "../models/session.js";

export class SessionCreateRepository {
  constructor(private readonly db: Pick<DatabaseSession, "session">) {}

  execute(userId: string, createdAt: Date, expiresAt: Date): Promise<Session> {
    return this.db.session.create({ data: { userId, createdAt, expiresAt } });
  }
}
