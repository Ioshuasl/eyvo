import type { Response } from "express";
import type { FieldError } from "./http_problem.js";
export function problem(
  res: Response,
  status: number,
  code: string,
  title: string,
  errors?: readonly FieldError[],
) {
  res
    .status(status)
    .type("application/problem+json")
    .json({
      type: "about:blank",
      title,
      status,
      code,
      requestId: res.locals.requestId,
      ...(errors && { errors }),
    });
}
