import type { Session } from "../models/session.js";
import type { AccessTokens } from "../ports/access_tokens.js";
import type {
  CreateRefresh,
  RefreshSecrets,
} from "../ports/refresh_secrets.js";
import type { TokenPair } from "../types/token_pair.js";

export class SessionIssueService {
  constructor(
    private readonly access: AccessTokens,
    private readonly refresh: RefreshSecrets,
  ) {}

  async execute(
    session: Session,
    now: Date,
    createRefresh: CreateRefresh,
  ): Promise<TokenPair> {
    const refresh = this.refresh.issue();
    await createRefresh(session.id, refresh.digest, now, session.expiresAt);
    const access = await this.access.issue(
      { userId: session.userId, sessionId: session.id },
      now,
      session.expiresAt,
    );
    return {
      ...access,
      tokenType: "Bearer",
      refreshToken: refresh.value,
      refreshExpiresAt: session.expiresAt.toISOString(),
    };
  }
}
