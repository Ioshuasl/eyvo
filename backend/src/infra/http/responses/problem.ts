import type { Response } from "express";
export function problem(
  res: Response,
  status: number,
  code: string,
  title: string,
) {
  res.status(status).type("application/problem+json").json({
    type: "about:blank",
    title,
    status,
    code,
    requestId: res.locals.requestId,
  });
}
