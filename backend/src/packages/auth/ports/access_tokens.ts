import type { AuthenticatedSubject } from "../../../shared/types/authenticated_subject.js";

export interface AccessTokens {
  issue(
    subject: AuthenticatedSubject,
    now: Date,
    expiresAt: Date,
  ): Promise<{ accessToken: string; expiresIn: number }>;
  verify(token: string, now: Date): Promise<AuthenticatedSubject | null>;
}
