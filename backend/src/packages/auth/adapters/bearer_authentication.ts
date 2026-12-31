import type { RequestHandler } from "express";
import { unauthenticated } from "../../../infra/http/middlewares/authenticated_request.js";
import type { AccessAuthentication } from "../auth_public.js";

export function bearerAuthentication(
  service: AccessAuthentication,
): RequestHandler {
  return async (req, res, next) => {
    const authorization = req.get("Authorization");
    if (!authorization) throw unauthenticated(false);
    const token = /^Bearer ([A-Za-z0-9_.-]+)$/i.exec(authorization)?.[1];
    if (!token || token.length > 8192) throw unauthenticated();
    const grant = await service.execute(token);
    if (!grant) throw unauthenticated();
    res.locals.subject = grant.subject;
    res.locals.accessExpiresAt = grant.expiresAt;
    next();
  };
}
