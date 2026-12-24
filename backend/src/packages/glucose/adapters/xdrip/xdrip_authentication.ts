import type { RequestHandler } from "express";
import { HttpProblem } from "../../../../infra/http/responses/http_problem.js";
import type { Clock } from "../../../../shared/types/clock.js";
import type {
  CredentialSecrets,
  DeviceIdentity,
} from "../../ports/glucose_credential.js";
import { XdripAdmission } from "./xdrip_admission.js";
import type { XdripLimits } from "./xdrip_limits.js";

const tooMany = (seconds: number) =>
  new HttpProblem(429, "TOO_MANY_REQUESTS", "Too Many Requests", {
    "Retry-After": String(seconds),
  });
const unauthenticated = () =>
  new HttpProblem(401, "UNAUTHENTICATED", "Authentication required");

/**
 * Authenticates the "api-secret" header. It runs before the body is read, and
 * it never accepts a user access token.
 */
export function xdripAuthentication(
  authenticate: (header: string) => Promise<DeviceIdentity | null>,
  secrets: Pick<CredentialSecrets, "digest">,
  limits: XdripLimits,
  clock: Clock,
): RequestHandler {
  const admission = new XdripAdmission(limits);
  return async (req, res, next) => {
    const header = req.get("api-secret") ?? "";
    // A header without the protocol's shape costs no lookup and no counter.
    const digest = secrets.digest(header);
    if (!digest) throw unauthenticated();
    // Only the socket address: forwarded headers are not trusted.
    const address = req.socket.remoteAddress ?? "unknown";
    const now = clock().getTime();
    const attempt = admission.admit(
      Buffer.from(digest).toString("hex"),
      address,
      now,
    );
    if (attempt.status === "refused") throw tooMany(attempt.retryAfter);
    let device: DeviceIdentity | null;
    try {
      device = await authenticate(header);
    } catch (error) {
      attempt.abort();
      throw error;
    }
    if (!device) {
      if (attempt.reject()) throw tooMany(60);
      throw unauthenticated();
    }
    const wait = attempt.succeed(device.sourceId);
    if (wait) throw tooMany(wait);
    res.locals.device = device;
    next();
  };
}
