import { Router, type RequestHandler } from "express";
import {
  forbidBody,
  forbidQuery,
  identityJson,
  validate,
} from "../../../infra/http/middlewares/identity_input.js";
import { HttpProblem } from "../../../infra/http/responses/http_problem.js";
import type { AuthRateLimit } from "../adapters/auth_rate_limit.js";
import type { AuthController } from "../controllers/auth_controller.js";
import { authAuthenticateSchema } from "../schemas/auth_authenticate_schema.js";
import { authLogoutSchema } from "../schemas/auth_logout_schema.js";
import { authRefreshSchema } from "../schemas/auth_refresh_schema.js";
import { authRegisterSchema } from "../schemas/auth_register_schema.js";
import { sessionIndexSchema } from "../schemas/session_index_schema.js";
import { sessionRevokeSchema } from "../schemas/session_revoke_schema.js";

function enforceLimit(retryAfter: number): void {
  if (retryAfter > 0) {
    throw new HttpProblem(429, "RATE_LIMITED", "Too Many Requests", {
      "Retry-After": String(retryAfter),
    });
  }
}

export function authEndpoint(
  controller: AuthController,
  authenticate: RequestHandler,
  rateLimit: AuthRateLimit,
): Router {
  const router = Router();
  const limitIp =
    (operation: "register" | "login" | "refresh"): RequestHandler =>
    (req, _res, next) => {
      enforceLimit(
        rateLimit.consumeIp(operation, req.socket.remoteAddress ?? "unknown"),
      );
      next();
    };

  router.post(
    "/register",
    limitIp("register"),
    forbidQuery,
    ...identityJson,
    (req, res) => {
      return controller.register(res, validate(authRegisterSchema, req.body));
    },
  );
  router.post(
    "/login",
    limitIp("login"),
    forbidQuery,
    ...identityJson,
    (req, res) => {
      const input = validate(authAuthenticateSchema, req.body);
      enforceLimit(rateLimit.consumeAccount(input.email));
      return controller.authenticate(res, input);
    },
  );
  router.post(
    "/refresh",
    limitIp("refresh"),
    forbidQuery,
    ...identityJson,
    (req, res) => {
      return controller.refresh(
        res,
        validate(authRefreshSchema, req.body).refreshToken,
      );
    },
  );
  router.post("/logout", authenticate, forbidBody, (req, res) => {
    validate(authLogoutSchema, req.query);
    return controller.logout(res);
  });
  router.get("/sessions", authenticate, forbidBody, (req, res) => {
    return controller.index(res, validate(sessionIndexSchema, req.query));
  });
  router.delete(
    "/sessions/:sessionId",
    authenticate,
    forbidBody,
    forbidQuery,
    (req, res) => {
      return controller.revoke(
        res,
        validate(sessionRevokeSchema, req.params).sessionId,
      );
    },
  );
  return router;
}
