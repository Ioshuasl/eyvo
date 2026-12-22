import { Router, type RequestHandler } from "express";
import {
  forbidBody,
  forbidQuery,
  identityJson,
  validate,
} from "../../../infra/http/middlewares/identity_input.js";
import type { GlucoseController } from "../controllers/glucose_controller.js";
import {
  glucoseCreateKeySchema,
  glucoseCreateSchema,
} from "../schemas/glucose_create_schema.js";
import { glucoseIndexSchema } from "../schemas/glucose_index_schema.js";

export function glucoseEndpoint(
  controller: GlucoseController,
  authenticate: RequestHandler,
): Router {
  const router = Router();
  router.post(
    "/readings",
    authenticate,
    forbidQuery,
    ...identityJson,
    (req, res) => {
      const headers = validate(glucoseCreateKeySchema, {
        "Idempotency-Key": req.get("Idempotency-Key"),
      });
      return controller.create(
        res,
        headers["Idempotency-Key"],
        validate(glucoseCreateSchema, req.body),
      );
    },
  );
  router.get("/readings", authenticate, forbidBody, (req, res) => {
    return controller.index(res, validate(glucoseIndexSchema, req.query));
  });
  return router;
}
