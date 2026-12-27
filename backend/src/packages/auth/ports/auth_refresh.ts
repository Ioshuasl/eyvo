import type { UserStatus } from "../../user/user_public.js";
import type { RefreshToken } from "../models/refresh_token.js";
import type { Session } from "../models/session.js";
import type { CreateRefresh } from "./refresh_secrets.js";
import type { TokenPair } from "../types/token_pair.js";
import type { SessionRevocation } from "./session_revocation.js";

export interface RefreshWork extends SessionRevocation {
  lockSession(sessionId: string): Promise<Session | null>;
  lockUserStatus(userId: string): Promise<UserStatus | null>;
  findRefresh(digest: Uint8Array<ArrayBuffer>): Promise<RefreshToken | null>;
  consumeRefresh(id: string, now: Date): Promise<void>;
  readonly createRefresh: CreateRefresh;
}

export type RefreshOutcome =
  | { readonly kind: "rotated"; readonly pair: TokenPair }
  | { readonly kind: "reused" }
  | { readonly kind: "rejected" };

export type AuthRefresh = (
  work: (ports: RefreshWork) => Promise<RefreshOutcome>,
) => Promise<RefreshOutcome>;
