import { json, Router, type RequestHandler } from "express";
import {
  forbidBody,
  forbidQuery,
  identityJson,
  invalidField,
  validate,
} from "../../../infra/http/middlewares/identity_input.js";
import { HttpProblem } from "../../../infra/http/responses/http_problem.js";
import type { GlucoseController } from "../controllers/glucose_controller.js";
import {
  glucoseCreateKeySchema,
  glucoseCreateSchema,
} from "../schemas/glucose_create_schema.js";
import { glucoseCredentialCreateSchema } from "../schemas/glucose_credential_create_schema.js";
import { glucoseCredentialDeleteSchema } from "../schemas/glucose_credential_delete_schema.js";
import { glucoseIndexSchema } from "../schemas/glucose_index_schema.js";
import {
  ENTRIES_BYTES,
  glucoseIngestSchema,
} from "../schemas/glucose_ingest_schema.js";
import { glucoseSynchronizeSchema } from "../schemas/glucose_synchronize_schema.js";

// xDrip may gzip its body; the limit applies to the inflated size.
const parseEntries = json({ limit: ENTRIES_BYTES, strict: true });

const entriesBody: RequestHandler = (req, res, next) => {
  if (!req.is("application/json")) {
    throw new HttpProblem(
      415,
      "UNSUPPORTED_MEDIA_TYPE",
      "Unsupported Media Type",
    );
  }
  parseEntries(req, res, (error?: unknown) => {
    // A corrupt compressed body has a 400 status but no parser error type.
    const corrupt =
      typeof error === "object" &&
      error !== null &&
      !("type" in error) &&
      "status" in error &&
      error.status === 400;
    next(
      corrupt
        ? new HttpProblem(400, "MALFORMED_JSON", "Malformed JSON")
        : error,
    );
  });
};

const acceptsEvents: RequestHandler = (req, _res, next) => {
  // Express answers HEAD with the GET route, which would never end.
  if (req.method !== "GET") {
    throw new HttpProblem(405, "METHOD_NOT_ALLOWED", "Method Not Allowed", {
      Allow: "GET",
    });
  }
  if (!req.accepts("text/event-stream")) {
    throw new HttpProblem(406, "NOT_ACCEPTABLE", "Not Acceptable");
  }
  next();
};

/** Names the operation in the HTTP log, also when authentication fails. */
const markSync: RequestHandler = (_req, res, next) => {
  res.locals.operation = "glucose.sync";
  next();
};

export function glucoseEndpoint(
  controller: GlucoseController,
  authenticate: RequestHandler,
  authenticateDevice: RequestHandler,
): Router {
  const router = Router();
  // Nightscout-compatible upload used by xDrip+. Not a native Eyvo contract.
  router.post(
    "/xdrip/v1/entries",
    authenticateDevice,
    entriesBody,
    (req, res) => {
      if (!Array.isArray(req.body)) throw invalidField("body", "invalid_type");
      return controller.ingest(res, validate(glucoseIngestSchema, req.body));
    },
  );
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
  router.get("/sync", markSync, authenticate, forbidBody, (req, res) =>
    controller.synchronize(res, validate(glucoseSynchronizeSchema, req.query)),
  );
  router.get(
    "/stream",
    authenticate,
    forbidQuery,
    forbidBody,
    acceptsEvents,
    (_req, res) => controller.subscribe(res),
  );
  router.post("/sources", authenticate, forbidQuery, forbidBody, (_req, res) =>
    controller.createSource(res),
  );
  router.get("/sources", authenticate, forbidQuery, forbidBody, (_req, res) =>
    controller.indexSources(res),
  );
  router.post(
    "/sources/:id/credential",
    authenticate,
    forbidQuery,
    forbidBody,
    (req, res) => {
      const { id } = validate(glucoseCredentialCreateSchema, req.params);
      return controller.createCredential(res, id);
    },
  );
  router.delete(
    "/sources/:id/credential",
    authenticate,
    forbidQuery,
    forbidBody,
    (req, res) => {
      const { id } = validate(glucoseCredentialDeleteSchema, req.params);
      return controller.deleteCredential(res, id);
    },
  );
  return router;
}
