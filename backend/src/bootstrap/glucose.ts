import type { RequestHandler, Router } from "express";
import type { createDatabase } from "../infra/database/database.js";
import { createAuditModule } from "../packages/audit/audit_module.js";
import type { AccessVerification } from "../packages/auth/auth_public.js";
import {
  createGlucoseIngestPorts,
  createGlucoseModule,
  createGlucosePorts,
  createGlucoseSnapshotPorts,
  createGlucoseSourcePorts,
  createGlucoseSubscription,
  type ReportIngest,
} from "../packages/glucose/glucose_module.js";
import { createUserIdentity } from "../packages/user/user_module.js";
import type { Clock } from "../shared/types/clock.js";
import type { EventStream } from "./event_stream.js";

export function composeGlucose(
  db: ReturnType<typeof createDatabase>,
  identity: { authenticate: RequestHandler; access: AccessVerification },
  env: NodeJS.ProcessEnv,
  clock: Clock,
  report: ReportIngest,
  events: EventStream,
): Router {
  const users = createUserIdentity(db.client);
  const { subscribe, receive } = createGlucoseSubscription(db.client, {
    access: identity.access,
    publisher: events.publisher,
    onError: events.onError,
    clock,
  });
  events.receive(receive);
  return createGlucoseModule(db.client, {
    snapshot: (read) =>
      db.snapshot((tx) => read(createGlucoseSnapshotPorts(tx))),
    subscribe,
    openStream: events.open,
    transaction: (work) => db.transaction((tx) => work(createGlucosePorts(tx))),
    ingestTransaction: (work) =>
      db.transaction((tx) => work(createGlucoseIngestPorts(tx))),
    sourceTransaction: (work) =>
      db.transaction((tx) =>
        work(createGlucoseSourcePorts(tx, createAuditModule(tx))),
      ),
    authenticate: identity.authenticate,
    ownerStatus: (ownerId) => users.status(ownerId),
    env,
    report,
    clock,
  });
}
