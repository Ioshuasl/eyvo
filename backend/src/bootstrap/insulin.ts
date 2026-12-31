import type { RequestHandler, Router } from "express";
import type { createDatabase } from "../infra/database/database.js";
import {
  createInsulinModule,
  createInsulinPorts,
} from "../packages/insulin/insulin_module.js";
import type { Clock } from "../shared/types/clock.js";

export function composeInsulin(
  db: ReturnType<typeof createDatabase>,
  identity: { authenticate: RequestHandler },
  clock: Clock,
): Router {
  return createInsulinModule(db.client, {
    transaction: (work) => db.transaction((tx) => work(createInsulinPorts(tx))),
    authenticate: identity.authenticate,
    clock,
  });
}
