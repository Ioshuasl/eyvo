import type { Clock } from "../../../shared/types/clock.js";
import type { RefreshToken } from "../models/refresh_token.js";
import { sessionIsActive } from "../models/session.js";
import type { AuthRefresh } from "../ports/auth_refresh.js";
import type { RefreshSecrets } from "../ports/refresh_secrets.js";
import type { TokenPair } from "../types/token_pair.js";
import type { SessionEndService } from "./session_end_service.js";
import type { SessionIssueService } from "./session_issue_service.js";

export class AuthRefreshService {
  constructor(
    private readonly findRefresh: (
      digest: Uint8Array<ArrayBuffer>,
    ) => Promise<RefreshToken | null>,
    private readonly transaction: AuthRefresh,
    private readonly secrets: RefreshSecrets,
    private readonly issue: SessionIssueService,
    private readonly end: SessionEndService,
    private readonly clock: Clock,
  ) {}

  async execute(
    refreshToken: string,
    requestId: string,
  ): Promise<TokenPair | null> {
    const digest = this.secrets.digest(refreshToken);
    if (!digest) return null;
    const candidate = await this.findRefresh(digest);
    if (!candidate) return null;

    const outcome = await this.transaction(async (ports) => {
      const session = await ports.lockSession(candidate.sessionId);
      if (
        !session ||
        (await ports.lockUserStatus(session.userId)) !== "active"
      ) {
        return { kind: "rejected" };
      }
      const token = await ports.findRefresh(digest);
      const now = this.clock();
      if (
        !token ||
        token.sessionId !== session.id ||
        !sessionIsActive(session, now)
      ) {
        return { kind: "rejected" };
      }

      if (token.usedAt) {
        await this.end.execute(
          ports,
          session,
          "refresh.reused",
          requestId,
          now,
        );
        // Returning normally commits family revocation before HTTP returns 401.
        return { kind: "reused" };
      }
      if (
        token.revokedAt ||
        token.expiresAt <= now ||
        token.createdAt > now ||
        Math.floor(session.expiresAt.getTime() / 1000) <=
          Math.floor(now.getTime() / 1000)
      ) {
        return { kind: "rejected" };
      }

      await ports.consumeRefresh(token.id, now);
      const pair = await this.issue.execute(session, now, ports.createRefresh);
      return { kind: "rotated", pair };
    });
    return outcome.kind === "rotated" ? outcome.pair : null;
  }
}
