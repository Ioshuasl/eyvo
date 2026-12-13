import type { AuthenticatedSubject } from "../../../shared/types/authenticated_subject.js";
import type { Clock } from "../../../shared/types/clock.js";
import type { RevokeTransaction } from "../ports/session_revocation.js";
import type { SessionEndService } from "./session_end_service.js";

export class SessionRevokeService {
  constructor(
    private readonly transaction: RevokeTransaction,
    private readonly end: SessionEndService,
    private readonly clock: Clock,
  ) {}

  execute(
    subject: AuthenticatedSubject,
    requestId: string,
    eventType: "session.logout" | "session.revoked" = "session.revoked",
  ): Promise<boolean> {
    return this.transaction(async (ports) => {
      const session = await ports.lockOwnedSession(subject);
      if (!session) return false;
      if (!session.revokedAt) {
        await this.end.execute(
          ports,
          session,
          eventType,
          requestId,
          this.clock(),
        );
      }
      return true;
    });
  }
}
