import type { Express, RequestHandler } from "express";
import type { createDatabase } from "../infra/database/database.js";
import { createAuditModule } from "../packages/audit/audit_module.js";
import type { AccessVerification } from "../packages/auth/auth_public.js";
import {
  createAuthModule,
  createCredentialWriter,
  createLoginPorts,
  createRefreshPorts,
  createRevokePorts,
  readAuthConfiguration,
} from "../packages/auth/auth_module.js";
import {
  createUserIdentity,
  createUserModule,
  createUserRegistration,
  createUserStatusLock,
} from "../packages/user/user_module.js";
import type { Clock } from "../shared/types/clock.js";

export async function composeIdentity(
  db: ReturnType<typeof createDatabase>,
  env: NodeJS.ProcessEnv,
  clock: Clock = () => new Date(),
): Promise<{
  mount: (app: Express) => void;
  authenticate: RequestHandler;
  access: AccessVerification;
}> {
  const config = readAuthConfiguration(env);
  const auth = await createAuthModule(
    db.client,
    createUserIdentity(db.client),
    {
      registration: (work) =>
        db.transaction((tx) =>
          work({
            ...createUserRegistration(tx),
            createCredential: createCredentialWriter(tx),
          }),
        ),
      login: (work) =>
        db.transaction((tx) =>
          work({
            ...createLoginPorts(tx),
            lockUserStatus: createUserStatusLock(tx),
            recordSecurityEvent: createAuditModule(tx),
          }),
        ),
      refresh: (work) =>
        db.transaction((tx) =>
          work({
            ...createRefreshPorts(tx),
            lockUserStatus: createUserStatusLock(tx),
            recordSecurityEvent: createAuditModule(tx),
          }),
        ),
      revoke: (work) =>
        db.transaction((tx) =>
          work({
            ...createRevokePorts(tx),
            recordSecurityEvent: createAuditModule(tx),
          }),
        ),
    },
    config,
    clock,
  );
  const users = createUserModule(db.client, auth.authenticate);
  return {
    authenticate: auth.authenticate,
    access: auth.access,
    mount: (app) => {
      app.use("/api/v1/auth", auth.router);
      app.use("/api/v1/users", users);
    },
  };
}
