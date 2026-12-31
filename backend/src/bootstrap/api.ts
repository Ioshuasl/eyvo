import type { Express } from "express";
import type { createDatabase } from "../infra/database/database.js";
import type { Clock } from "../shared/types/clock.js";
import type { ReportIngest } from "../packages/glucose/glucose_module.js";
import { unavailableEventStream, type EventStream } from "./event_stream.js";
import { composeGlucose } from "./glucose.js";
import { composeIdentity } from "./identity.js";
import { composeInsulin } from "./insulin.js";
import { composeNutrition } from "./nutrition.js";

export async function composeApi(
  db: ReturnType<typeof createDatabase>,
  env: NodeJS.ProcessEnv,
  clock: Clock = () => new Date(),
  report: ReportIngest = () => undefined,
  events: EventStream = unavailableEventStream,
): Promise<(app: Express) => void> {
  const identity = await composeIdentity(db, env, clock);
  const glucose = composeGlucose(db, identity, env, clock, report, events);
  const insulin = composeInsulin(db, identity, clock);
  const nutrition = composeNutrition(db, identity, clock);
  return (app) => {
    identity.mount(app);
    app.use("/api/v1/glucose", glucose);
    app.use("/api/v1/insulin", insulin);
    app.use("/api/v1/nutrition", nutrition);
  };
}
