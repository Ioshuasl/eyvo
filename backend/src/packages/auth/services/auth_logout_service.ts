import type { AuthenticatedSubject } from "../../../shared/types/authenticated_subject.js";
import type { SessionRevokeService } from "./session_revoke_service.js";

export class AuthLogoutService {
  constructor(private readonly revoke: SessionRevokeService) {}

  async execute(
    subject: AuthenticatedSubject,
    requestId: string,
  ): Promise<void> {
    await this.revoke.execute(subject, requestId, "session.logout");
  }
}
