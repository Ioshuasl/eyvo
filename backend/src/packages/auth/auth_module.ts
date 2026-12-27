import { randomBytes } from "node:crypto";
import type { RequestHandler, Router } from "express";
import type { DatabaseSession } from "../../infra/database/database.js";
import type { Clock } from "../../shared/types/clock.js";
import type { UserIdentity } from "../user/user_public.js";
import type { AccessVerification } from "./auth_public.js";
import { readAccessTokenKeys } from "./adapters/access_token_keys.js";
import { ArgonPasswordHasher } from "./adapters/argon_password_hasher.js";
import { AuthRateLimit, readAuthLimits } from "./adapters/auth_rate_limit.js";
import { bearerAuthentication } from "./adapters/bearer_authentication.js";
import { JwtAccessTokens } from "./adapters/jwt_access_tokens.js";
import { opaqueRefreshSecrets } from "./adapters/opaque_refresh_secrets.js";
import { SignedSessionCursor } from "./adapters/signed_session_cursor.js";
import { AuthController } from "./controllers/auth_controller.js";
import { authEndpoint } from "./endpoints/auth_endpoint.js";
import type { AuthLogin, LoginWork } from "./ports/auth_login.js";
import type { AuthRefresh, RefreshWork } from "./ports/auth_refresh.js";
import type {
  AuthRegistration,
  RegistrationWork,
} from "./ports/auth_registration.js";
import type { CreateRefresh } from "./ports/refresh_secrets.js";
import type {
  RevokeTransaction,
  RevokeWork,
  SessionRevocation,
} from "./ports/session_revocation.js";
import { CredentialCreateRepository } from "./repositories/credential_create_repository.js";
import { CredentialFindRepository } from "./repositories/credential_find_repository.js";
import { CredentialLockRepository } from "./repositories/credential_lock_repository.js";
import { RefreshTokenConsumeRepository } from "./repositories/refresh_token_consume_repository.js";
import { RefreshTokenCreateRepository } from "./repositories/refresh_token_create_repository.js";
import { RefreshTokenFindRepository } from "./repositories/refresh_token_find_repository.js";
import { RefreshTokenRevokeRepository } from "./repositories/refresh_token_revoke_repository.js";
import { SessionCreateRepository } from "./repositories/session_create_repository.js";
import { SessionFindRepository } from "./repositories/session_find_repository.js";
import { SessionIndexRepository } from "./repositories/session_index_repository.js";
import { SessionLockRepository } from "./repositories/session_lock_repository.js";
import { SessionRevokeRepository } from "./repositories/session_revoke_repository.js";
import { AccessAuthenticateService } from "./services/access_authenticate_service.js";
import { AccessVerifyService } from "./services/access_verify_service.js";
import { AuthAuthenticateService } from "./services/auth_authenticate_service.js";
import { AuthLogoutService } from "./services/auth_logout_service.js";
import { AuthRefreshService } from "./services/auth_refresh_service.js";
import { AuthRegisterService } from "./services/auth_register_service.js";
import { SessionEndService } from "./services/session_end_service.js";
import { SessionIndexService } from "./services/session_index_service.js";
import { SessionIssueService } from "./services/session_issue_service.js";
import { SessionRevokeService } from "./services/session_revoke_service.js";

export function readAuthConfiguration(env: NodeJS.ProcessEnv) {
  return { keys: readAccessTokenKeys(env), limits: readAuthLimits(env) };
}

type AuthConfiguration = ReturnType<typeof readAuthConfiguration>;

interface AuthTransactions {
  readonly registration: AuthRegistration;
  readonly login: AuthLogin;
  readonly refresh: AuthRefresh;
  readonly revoke: RevokeTransaction;
}

export async function createAuthModule(
  db: DatabaseSession,
  users: UserIdentity,
  transactions: AuthTransactions,
  config: AuthConfiguration,
  clock: Clock,
): Promise<{
  router: Router;
  authenticate: RequestHandler;
  access: AccessVerification;
}> {
  const passwords = await ArgonPasswordHasher.create();
  const tokens = new JwtAccessTokens(config.keys);
  const credentials = new CredentialFindRepository(db);
  const sessions = new SessionFindRepository(db);
  const refreshTokens = new RefreshTokenFindRepository(db);
  const sessionsIndex = new SessionIndexRepository(db);
  const issue = new SessionIssueService(tokens, opaqueRefreshSecrets);
  const end = new SessionEndService();
  const revoke = new SessionRevokeService(transactions.revoke, end, clock);
  const access = new AccessVerifyService(
    (subject) => sessions.execute(subject),
    users,
    clock,
  );
  const authenticate = bearerAuthentication(
    new AccessAuthenticateService(tokens, access, clock),
  );
  const controller = new AuthController({
    register: new AuthRegisterService(transactions.registration, passwords),
    authenticate: new AuthAuthenticateService(
      users,
      (id) => credentials.execute(id),
      transactions.login,
      passwords,
      issue,
      clock,
    ),
    refresh: new AuthRefreshService(
      (digest) => refreshTokens.execute(digest),
      transactions.refresh,
      opaqueRefreshSecrets,
      issue,
      end,
      clock,
    ),
    logout: new AuthLogoutService(revoke),
    revoke,
    index: new SessionIndexService(
      (id, now, take, after) => sessionsIndex.execute(id, now, take, after),
      new SignedSessionCursor(randomBytes(32)),
      clock,
    ),
  });
  return {
    authenticate,
    access,
    router: authEndpoint(
      controller,
      authenticate,
      new AuthRateLimit(config.limits, randomBytes(32), clock),
    ),
  };
}

export function createCredentialWriter(
  db: DatabaseSession,
): RegistrationWork["createCredential"] {
  const repository = new CredentialCreateRepository(db);
  return (userId, passwordHash) => repository.execute(userId, passwordHash);
}

function createRefreshWriter(db: DatabaseSession): CreateRefresh {
  const repository = new RefreshTokenCreateRepository(db);
  return (id, digest, now, expiry) =>
    repository.execute(id, digest, now, expiry);
}

export function createLoginPorts(
  db: DatabaseSession,
): Pick<LoginWork, "lockCredential" | "createSession" | "createRefresh"> {
  const credentials = new CredentialLockRepository(db);
  const sessions = new SessionCreateRepository(db);
  return {
    lockCredential: (id) => credentials.execute(id),
    createSession: (id, now, expiry) => sessions.execute(id, now, expiry),
    createRefresh: createRefreshWriter(db),
  };
}

function createRevocationWriters(
  db: DatabaseSession,
): Pick<SessionRevocation, "revokeSession" | "revokeRefreshTokens"> {
  const sessions = new SessionRevokeRepository(db);
  const tokens = new RefreshTokenRevokeRepository(db);
  return {
    revokeSession: (subject, now) => sessions.execute(subject, now),
    revokeRefreshTokens: (subject, now) => tokens.execute(subject, now),
  };
}

export function createRefreshPorts(
  db: DatabaseSession,
): Omit<RefreshWork, "lockUserStatus" | "recordSecurityEvent"> {
  const lock = new SessionLockRepository(db);
  const find = new RefreshTokenFindRepository(db);
  const consume = new RefreshTokenConsumeRepository(db);
  return {
    lockSession: (id) => lock.execute(id, null),
    findRefresh: (digest) => find.execute(digest),
    consumeRefresh: (id, now) => consume.execute(id, now),
    createRefresh: createRefreshWriter(db),
    ...createRevocationWriters(db),
  };
}

export function createRevokePorts(
  db: DatabaseSession,
): Omit<RevokeWork, "recordSecurityEvent"> {
  const repository = new SessionLockRepository(db);
  return {
    lockOwnedSession: ({ sessionId, userId }) =>
      repository.execute(sessionId, userId),
    ...createRevocationWriters(db),
  };
}
