import type { SecurityEventType } from "../../audit/audit_public.js";
import type { Session } from "../models/session.js";
import type { SessionRevocation } from "../ports/session_revocation.js";

export class SessionEndService {
  async execute(
    ports: SessionRevocation,
    session: Session,
    eventType: Exclude<SecurityEventType, "session.created">,
    requestId: string,
    now: Date,
  ): Promise<void> {
    const subject = { userId: session.userId, sessionId: session.id };
    const revokedAt = new Date(
      Math.max(now.getTime(), session.createdAt.getTime()),
    );
    await ports.revokeSession(subject, revokedAt);
    await ports.revokeRefreshTokens(subject, revokedAt);
    await ports.recordSecurityEvent({
      eventType,
      actorId: subject.userId,
      sessionId: subject.sessionId,
      requestId,
      createdAt: revokedAt,
    });
  }
}
