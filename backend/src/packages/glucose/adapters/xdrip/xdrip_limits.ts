import { z } from "zod";

const limit = (fallback: number) =>
  z.coerce.number().int().min(1).max(10_000).default(fallback);
const limits = z.object({
  /** Requests per source per minute. xDrip backfill sends about 30. */
  EYVO_XDRIP_REQUEST_LIMIT: limit(120),
  /** Failed authentications per address per 15 minutes. */
  EYVO_XDRIP_FAILURE_LIMIT: limit(30),
});

export function readXdripLimits(env: NodeJS.ProcessEnv) {
  const result = limits.safeParse(env);
  if (!result.success) {
    throw new Error(
      "Invalid configuration: " +
        result.error.issues.map((issue) => issue.path.join(".")).join(", "),
    );
  }
  return {
    requests: result.data.EYVO_XDRIP_REQUEST_LIMIT,
    failures: result.data.EYVO_XDRIP_FAILURE_LIMIT,
  };
}
