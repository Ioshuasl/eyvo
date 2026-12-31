import { randomUUID } from "node:crypto";
import express, { type ErrorRequestHandler, type Express } from "express";
import type { Logger } from "pino";
import swagger from "swagger-ui-express";
import { registerHealth } from "./infra/health/health_endpoint.js";
import {
  HealthController,
  type Probe,
} from "./infra/health/health_controller.js";
import { problem } from "./infra/http/responses/problem.js";
import { openapi } from "./infra/health/openapi.js";
import { errorSummary } from "./infra/observability/error_summary.js";
import { HttpProblem } from "./infra/http/responses/http_problem.js";
import { DependencyUnavailable } from "./shared/errors/dependency_unavailable.js";

interface AppModules {
  readonly mount: (app: Express) => void;
  readonly document: object;
}

function parserProblem(error: unknown): HttpProblem | undefined {
  if (error instanceof URIError && "status" in error && error.status === 400) {
    return new HttpProblem(422, "VALIDATION_ERROR", "Invalid request", {}, [
      { field: "path", code: "invalid_encoding" },
    ]);
  }
  if (typeof error !== "object" || error === null || !("type" in error)) return;
  switch (error.type) {
    case "entity.parse.failed":
    case "request.aborted":
    case "request.size.invalid":
      return new HttpProblem(400, "MALFORMED_JSON", "Malformed JSON");
    case "entity.too.large":
      return new HttpProblem(413, "PAYLOAD_TOO_LARGE", "Payload Too Large");
    case "charset.unsupported":
    case "encoding.unsupported":
      return new HttpProblem(
        415,
        "UNSUPPORTED_MEDIA_TYPE",
        "Unsupported Media Type",
      );
  }
}

export function createApp(
  probe: Probe,
  logger: Logger,
  localDocs = false,
  modules?: AppModules,
) {
  const app = express();
  const anonymousFailures = { 401: 0, 429: 0 };
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    const requestId = randomUUID();
    const start = performance.now();
    res.locals.requestId = requestId;
    res.set("X-Request-Id", requestId).set("Cache-Control", "no-store");
    res.on("finish", () => {
      const status = res.statusCode;
      logger.info(
        {
          requestId,
          status,
          method: req.method,
          durationMs: Math.round(performance.now() - start),
          // Only this fixed value is logged, never what the request carries.
          ...(res.locals.operation === "glucose.sync" && {
            operation: "glucose.sync",
          }),
        },
        "http",
      );
      if (status === 401 || status === 429) {
        const count = ++anonymousFailures[status];
        if (Number.isInteger(Math.log2(count))) {
          logger.info({ status, count }, "anonymous request failures");
        }
      }
    });
    next();
  });
  registerHealth(app, new HealthController(probe));
  modules?.mount(app);
  if (localDocs) {
    const document = modules?.document ?? openapi;
    app.get("/openapi.json", (_, res) => {
      res.json(document);
    });
    app.use("/docs", swagger.serve, swagger.setup(document));
  }
  app.use((_, res) => problem(res, 404, "NOT_FOUND", "Not Found"));
  const handleError: ErrorRequestHandler = (
    error: unknown,
    _req,
    res,
    _next,
  ) => {
    const fault = error instanceof HttpProblem ? error : parserProblem(error);
    if (!fault) {
      logger.error(
        { requestId: res.locals.requestId, ...errorSummary(error) },
        "request failed",
      );
    }
    if (res.headersSent) {
      res.destroy();
      return;
    }
    if (fault) {
      res.set({ ...fault.headers });
      problem(res, fault.status, fault.code, fault.title, fault.errors);
    } else if (error instanceof DependencyUnavailable) {
      problem(res, 503, "DEPENDENCY_UNAVAILABLE", "Service Unavailable");
    } else {
      problem(res, 500, "INTERNAL_ERROR", "Internal Server Error");
    }
  };
  app.use(handleError);
  return app;
}
