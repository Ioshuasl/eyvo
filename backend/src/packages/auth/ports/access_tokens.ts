import type { AuthenticatedSubject } from "../../../shared/types/authenticated_subject.js";
import type { AccessGrant } from "../auth_public.js";

export interface AccessTokens {
  issue(
    subject: AuthenticatedSubject,
    now: Date,
    expiresAt: Date,
  ): Promise<{ accessToken: string; expiresIn: number }>;
  verify(token: string, now: Date): Promise<AccessGrant | null>;
}
