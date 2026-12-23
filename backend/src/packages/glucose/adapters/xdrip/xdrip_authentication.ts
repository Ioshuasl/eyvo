import type { RequestHandler } from "express";
import { HttpProblem } from "../../../../infra/http/responses/http_problem.js";
import type { Clock } from "../../../../shared/types/clock.js";
import { FixedWindowLimit } from "../../../../shared/utils/fixed_window_limit.js";
import type { DeviceIdentity } from "../../ports/glucose_credential.js";

const tooMany = (seconds: number) =>
  new HttpProblem(429, "TOO_MANY_REQUESTS", "Too Many Requests", {
    "Retry-After": String(seconds),
  });

/**
 * Authenticates the "api-secret" header. It runs before the body is read, and
 * it never accepts a user access token.
 */
export function xdripAuthentication(
  authenticate: (header: string) => Promise<DeviceIdentity | null>,
  limits: { requests: number; failures: number },
  clock: Clock,
): RequestHandler {
  const failures = new FixedWindowLimit(limits.failures, 15 * 60_000);
  const requests = new FixedWindowLimit(limits.requests, 60_000);
  return async (req, res, next) => {
    const address = req.socket.remoteAddress ?? "unknown";
    const now = clock().getTime();
    const device = await authenticate(req.get("api-secret") ?? "");
    if (!device) {
      // Only failures are throttled: behind a proxy or NAT the address is
      // shared, and it must not lock a valid credential out.
      const blocked = failures.consume(address, now);
      if (blocked) throw tooMany(blocked);
      throw new HttpProblem(401, "UNAUTHENTICATED", "Authentication required");
    }
    const wait = requests.consume(device.sourceId, now);
    if (wait) throw tooMany(wait);
    res.locals.device = device;
    next();
  };
}
