import type { RequestHandler, Router } from "express";
import type { createDatabase } from "../infra/database/database.js";
import {
  createFoodShow,
  createNutritionModule,
} from "../packages/nutrition/nutrition_module.js";
import type { Clock } from "../shared/types/clock.js";

export function composeNutrition(
  db: ReturnType<typeof createDatabase>,
  identity: { authenticate: RequestHandler },
  clock: Clock,
): Router {
  return createNutritionModule(db.client, {
    showFood: (id) => db.snapshot((tx) => createFoodShow(tx)(id)),
    authenticate: identity.authenticate,
    clock,
  });
}
