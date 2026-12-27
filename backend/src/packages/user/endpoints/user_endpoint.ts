import { Router, type RequestHandler } from "express";
import {
  forbidBody,
  validate,
} from "../../../infra/http/middlewares/identity_input.js";
import type { UserController } from "../controllers/user_controller.js";
import { userShowSchema } from "../schemas/user_show_schema.js";

export function userEndpoint(
  controller: UserController,
  authenticate: RequestHandler,
): Router {
  const router = Router();
  router.get("/me", authenticate, forbidBody, (req, res) => {
    validate(userShowSchema, req.query);
    return controller.show(res);
  });
  return router;
}
