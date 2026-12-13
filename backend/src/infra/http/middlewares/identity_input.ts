import { json, type RequestHandler } from "express";
import { z } from "zod";
import { HttpProblem } from "../responses/http_problem.js";

const requireJson: RequestHandler = (req, _res, next) => {
  if (
    !req.is("application/json") &&
    !req.get("Content-Type")?.match(/^application\/json(?:\s*;|$)/i)
  ) {
    throw new HttpProblem(
      415,
      "UNSUPPORTED_MEDIA_TYPE",
      "Unsupported Media Type",
    );
  }
  next();
};

export const identityJson = [
  requireJson,
  json({ limit: "16kb", strict: true, inflate: false }),
];

export const forbidQuery: RequestHandler = (req, _res, next) => {
  if (Object.keys(req.query).length > 0)
    throw invalidField("query", "unexpected");
  next();
};

export const forbidBody: RequestHandler = (req, _res, next) => {
  if (
    req.get("transfer-encoding") ||
    (req.get("content-length") && req.get("content-length") !== "0")
  ) {
    throw invalidField("body", "unexpected");
  }
  next();
};

export function invalidField(field: string, code: string): HttpProblem {
  return new HttpProblem(422, "VALIDATION_ERROR", "Invalid request", {}, [
    { field, code },
  ]);
}

export function validate<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new HttpProblem(
      422,
      "VALIDATION_ERROR",
      "Invalid request",
      {},
      parsed.error.issues.map((issue) => ({
        field: issue.path.join(".") || "request",
        code: issue.code,
      })),
    );
  }
  return parsed.data;
}
