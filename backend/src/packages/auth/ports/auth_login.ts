import type { RecordSecurityEvent } from "../../audit/audit_public.js";
import type { UserStatus } from "../../user/user_public.js";
import type { Credential } from "../models/credential.js";
import type { Session } from "../models/session.js";
import type { CreateRefresh } from "./refresh_secrets.js";
import type { TokenPair } from "../types/token_pair.js";

export interface LoginWork {
  lockUserStatus(userId: string): Promise<UserStatus | null>;
  lockCredential(userId: string): Promise<Credential | null>;
  createSession(
    userId: string,
    createdAt: Date,
    expiresAt: Date,
  ): Promise<Session>;
  readonly createRefresh: CreateRefresh;
  readonly recordSecurityEvent: RecordSecurityEvent;
}

export type AuthLogin = (
  work: (ports: LoginWork) => Promise<TokenPair | null>,
) => Promise<TokenPair | null>;
