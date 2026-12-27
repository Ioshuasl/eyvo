import type { Clock } from "../../../shared/types/clock.js";
import type { UserIdentity } from "../../user/user_public.js";
import { sameCredential, type Credential } from "../models/credential.js";
import { SESSION_TTL_MS } from "../models/session.js";
import type { AuthLogin } from "../ports/auth_login.js";
import type { PasswordHasher } from "../ports/password_hasher.js";
import type { TokenPair } from "../types/token_pair.js";
import type { SessionIssueService } from "./session_issue_service.js";

export class AuthAuthenticateService {
  constructor(
    private readonly users: Pick<UserIdentity, "findByEmail">,
    private readonly findCredential: (
      userId: string,
    ) => Promise<Credential | null>,
    private readonly transaction: AuthLogin,
    private readonly passwords: PasswordHasher,
    private readonly issue: SessionIssueService,
    private readonly clock: Clock,
  ) {}

  async execute(
    email: string,
    password: string,
    requestId: string,
  ): Promise<TokenPair | null> {
    const user = await this.users.findByEmail(email);
    const credential = user && (await this.findCredential(user.id));
    const valid = await this.passwords.verify(
      password,
      credential?.passwordHash ?? null,
    );
    if (!user || !credential || !valid || user.status !== "active") return null;

    return this.transaction(async (ports) => {
      if ((await ports.lockUserStatus(user.id)) !== "active") return null;
      if (!sameCredential(credential, await ports.lockCredential(user.id)))
        return null;

      const now = this.clock();
      const session = await ports.createSession(
        user.id,
        now,
        new Date(now.getTime() + SESSION_TTL_MS),
      );
      const pair = await this.issue.execute(session, now, ports.createRefresh);
      await ports.recordSecurityEvent({
        eventType: "session.created",
        actorId: user.id,
        sessionId: session.id,
        requestId,
        createdAt: now,
      });
      return pair;
    });
  }
}
