import type { AuthenticatedSubject } from "../../../shared/types/authenticated_subject.js";
import type { Clock } from "../../../shared/types/clock.js";
import type { UserIdentity } from "../../user/user_public.js";
import type { AccessGrant, AccessVerification } from "../auth_public.js";
import { sessionIsActive, type Session } from "../models/session.js";

export class AccessVerifyService implements AccessVerification {
  constructor(
    private readonly findSession: (
      subject: AuthenticatedSubject,
    ) => Promise<Session | null>,
    private readonly users: Pick<UserIdentity, "status">,
    private readonly clock: Clock,
  ) {}

  async execute({ subject, expiresAt }: AccessGrant): Promise<boolean> {
    if (expiresAt <= this.clock()) return false;
    if ((await this.users.status(subject.userId)) !== "active") return false;
    const session = await this.findSession(subject);
    const now = this.clock();
    return session !== null && sessionIsActive(session, now) && expiresAt > now;
  }
}
