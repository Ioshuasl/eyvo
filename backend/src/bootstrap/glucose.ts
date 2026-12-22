import type { RequestHandler, Router } from "express";
import type { createDatabase } from "../infra/database/database.js";
import {
  createGlucoseModule,
  createGlucosePorts,
} from "../packages/glucose/glucose_module.js";
import type { Clock } from "../shared/types/clock.js";

export function composeGlucose(
  db: ReturnType<typeof createDatabase>,
  authenticate: RequestHandler,
  clock: Clock,
): Router {
  return createGlucoseModule(
    db.client,
    (work) => db.transaction((tx) => work(createGlucosePorts(tx))),
    authenticate,
    clock,
  );
}
