import type { AuthenticatedSubject } from "../../shared/types/authenticated_subject.js";

/** What a valid access token granted. Holding it does not prove it still holds. */
export interface AccessGrant {
  readonly subject: AuthenticatedSubject;
  readonly expiresAt: Date;
}

export interface AccessAuthentication {
  execute(token: string): Promise<AccessGrant | null>;
}

/**
 * Checks again, against the stored user and session, a grant obtained when a
 * long-lived operation started. Rejects when the check cannot be made.
 */
export interface AccessVerification {
  execute(grant: AccessGrant): Promise<boolean>;
}
