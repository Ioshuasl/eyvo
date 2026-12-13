import { randomUUID } from "node:crypto";
import express, { type ErrorRequestHandler } from "express";
import type { Logger } from "pino";
import swagger from "swagger-ui-express";
import { registerHealth } from "./infra/health/health_endpoint.js";
import {
  HealthController,
  type Probe,
} from "./infra/health/health_controller.js";
import { problem } from "./infra/http/responses/problem.js";
import { openapi } from "./infra/health/openapi.js";
export function createApp(probe: Probe, logger: Logger, localDocs = false) {
  const app = express();
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    const requestId = randomUUID();
    const start = performance.now();
    res.locals.requestId = requestId;
    res.set("X-Request-Id", requestId).set("Cache-Control", "no-store");
    res.on("finish", () =>
      logger.info(
        {
          requestId,
          status: res.statusCode,
          method: req.method,
          durationMs: Math.round(performance.now() - start),
        },
        "http",
      ),
    );
    next();
  });
  registerHealth(app, new HealthController(probe));
  if (localDocs) {
    app.get("/openapi.json", (_, res) => {
      res.json(openapi);
    });
    app.use("/docs", swagger.serve, swagger.setup(openapi));
  }
  app.use((_, res) => problem(res, 404, "NOT_FOUND", "Not Found"));
  const handleError: ErrorRequestHandler = (_error, _req, res, next) => {
    if (res.headersSent) return next(_error);
    problem(res, 500, "INTERNAL_ERROR", "Internal Server Error");
  };
  app.use(handleError);
  return app;
}
