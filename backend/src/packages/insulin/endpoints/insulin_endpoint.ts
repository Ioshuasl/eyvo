import { Router, type RequestHandler } from "express";
import {
  forbidBody,
  forbidQuery,
  identityJson,
  validate,
} from "../../../infra/http/middlewares/identity_input.js";
import type { InsulinController } from "../controllers/insulin_controller.js";
import {
  insulinCreateKeySchema,
  insulinCreateSchema,
} from "../schemas/insulin_create_schema.js";
import { insulinIndexSchema } from "../schemas/insulin_index_schema.js";

export function insulinEndpoint(
  controller: InsulinController,
  authenticate: RequestHandler,
): Router {
  const router = Router();
  router.post(
    "/administrations",
    authenticate,
    forbidQuery,
    ...identityJson,
    (req, res) => {
      const headers = validate(insulinCreateKeySchema, {
        "Idempotency-Key": req.get("Idempotency-Key"),
      });
      return controller.create(
        res,
        headers["Idempotency-Key"],
        validate(insulinCreateSchema, req.body),
      );
    },
  );
  router.get("/administrations", authenticate, forbidBody, (req, res) =>
    controller.index(res, validate(insulinIndexSchema, req.query)),
  );
  return router;
}
