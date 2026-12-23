import type { RequestHandler, Router } from "express";
import type { createDatabase } from "../infra/database/database.js";
import { createAuditModule } from "../packages/audit/audit_module.js";
import {
  createGlucoseIngestPorts,
  createGlucoseModule,
  createGlucosePorts,
  createGlucoseSourcePorts,
  type ReportIngest,
} from "../packages/glucose/glucose_module.js";
import { createUserIdentity } from "../packages/user/user_module.js";
import type { Clock } from "../shared/types/clock.js";

export function composeGlucose(
  db: ReturnType<typeof createDatabase>,
  authenticate: RequestHandler,
  env: NodeJS.ProcessEnv,
  clock: Clock,
  report: ReportIngest,
): Router {
  const users = createUserIdentity(db.client);
  return createGlucoseModule(db.client, {
    transaction: (work) => db.transaction((tx) => work(createGlucosePorts(tx))),
    ingestTransaction: (work) =>
      db.transaction((tx) => work(createGlucoseIngestPorts(tx))),
    sourceTransaction: (work) =>
      db.transaction((tx) =>
        work(createGlucoseSourcePorts(tx, createAuditModule(tx))),
      ),
    authenticate,
    ownerStatus: (ownerId) => users.status(ownerId),
    env,
    report,
    clock,
  });
}
