import { randomBytes } from "node:crypto";
import type { RequestHandler, Router } from "express";
import type { DatabaseSession } from "../../infra/database/database.js";
import type { Clock } from "../../shared/types/clock.js";
import { SignedFoodCursor } from "./adapters/signed_food_cursor.js";
import { NutritionController } from "./controllers/nutrition_controller.js";
import { nutritionEndpoint } from "./endpoints/nutrition_endpoint.js";
import type { ShowFood } from "./ports/food_read.js";
import { FoodIndexRepository } from "./repositories/food_index_repository.js";
import { FoodShowRepository } from "./repositories/food_show_repository.js";
import { FoodIndexService } from "./services/food_index_service.js";
import { FoodShowService } from "./services/food_show_service.js";

export function createFoodShow(db: DatabaseSession): ShowFood {
  const foods = new FoodShowRepository(db);
  return (id) => foods.execute(id);
}

export interface NutritionModuleOptions {
  /** Reads the food, its nutrients and measures from one committed state. */
  readonly showFood: ShowFood;
  readonly authenticate: RequestHandler;
  readonly clock: Clock;
}

export function createNutritionModule(
  db: DatabaseSession,
  { showFood, authenticate, clock }: NutritionModuleOptions,
): Router {
  const foods = new FoodIndexRepository(db);
  const controller = new NutritionController({
    index: new FoodIndexService(
      (filter, take, afterId) => foods.execute(filter, take, afterId),
      new SignedFoodCursor(randomBytes(32)),
      clock,
    ),
    show: new FoodShowService(showFood),
  });
  return nutritionEndpoint(controller, authenticate);
}
