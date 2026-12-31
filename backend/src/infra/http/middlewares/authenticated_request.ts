import type { Response } from "express";
import type { AuthenticatedSubject } from "../../../shared/types/authenticated_subject.js";
import { HttpProblem } from "../responses/http_problem.js";

export function unauthenticated(invalid = true): HttpProblem {
  return new HttpProblem(401, "UNAUTHENTICATED", "Authentication required", {
    "WWW-Authenticate": invalid ? 'Bearer error="invalid_token"' : "Bearer",
  });
}

export function authenticatedSubject(res: Response): AuthenticatedSubject {
  const subject: AuthenticatedSubject | undefined = res.locals.subject;
  if (!subject) throw unauthenticated(false);
  return subject;
}

/** Instant after which the access token of this request is no longer valid. */
export function accessExpiry(res: Response): Date {
  const expiresAt: Date | undefined = res.locals.accessExpiresAt;
  if (!expiresAt) throw unauthenticated(false);
  return expiresAt;
}
