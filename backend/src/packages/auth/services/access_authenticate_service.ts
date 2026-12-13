import type { AuthenticatedSubject } from "../../../shared/types/authenticated_subject.js";
import type { Clock } from "../../../shared/types/clock.js";
import type { UserIdentity } from "../../user/user_public.js";
import { sessionIsActive, type Session } from "../models/session.js";
import type { AccessTokens } from "../ports/access_tokens.js";

export class AccessAuthenticateService {
  constructor(
    private readonly tokens: AccessTokens,
    private readonly findSession: (
      subject: AuthenticatedSubject,
    ) => Promise<Session | null>,
    private readonly users: Pick<UserIdentity, "status">,
    private readonly clock: Clock,
  ) {}

  async execute(token: string): Promise<AuthenticatedSubject | null> {
    const subject = await this.tokens.verify(token, this.clock());
    if (!subject) return null;
    if ((await this.users.status(subject.userId)) !== "active") return null;
    const session = await this.findSession(subject);
    if (!session || !sessionIsActive(session, this.clock())) return null;
    return subject;
  }
}
