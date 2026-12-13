import type { RecordSecurityEvent } from "../../audit/audit_public.js";
import type { AuthenticatedSubject } from "../../../shared/types/authenticated_subject.js";
import type { Session } from "../models/session.js";

export interface SessionRevocation {
  revokeSession(subject: AuthenticatedSubject, now: Date): Promise<void>;
  revokeRefreshTokens(subject: AuthenticatedSubject, now: Date): Promise<void>;
  readonly recordSecurityEvent: RecordSecurityEvent;
}

export interface RevokeWork extends SessionRevocation {
  lockOwnedSession(subject: AuthenticatedSubject): Promise<Session | null>;
}

export type RevokeTransaction = (
  work: (ports: RevokeWork) => Promise<boolean>,
) => Promise<boolean>;
