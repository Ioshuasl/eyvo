import { Router, type RequestHandler } from "express";
import {
  forbidBody,
  validate,
} from "../../../infra/http/middlewares/identity_input.js";
import type { NutritionController } from "../controllers/nutrition_controller.js";
import { foodIndexSchema } from "../schemas/food_index_schema.js";
import {
  foodShowParamsSchema,
  foodShowSchema,
} from "../schemas/food_show_schema.js";

export function nutritionEndpoint(
  controller: NutritionController,
  authenticate: RequestHandler,
): Router {
  const router = Router();
  router.get("/foods", authenticate, forbidBody, (req, res) =>
    controller.index(res, validate(foodIndexSchema, req.query)),
  );
  router.get("/foods/:foodId", authenticate, forbidBody, (req, res) =>
    controller.show(
      res,
      validate(foodShowParamsSchema, req.params).foodId,
      validate(foodShowSchema, req.query),
    ),
  );
  return router;
}
