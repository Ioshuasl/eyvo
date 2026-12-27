import { z } from "zod";

const limit = (fallback: number) =>
  z.coerce.number().int().min(1).max(10_000).default(fallback);
const limits = z.object({
  /** Requests per source per minute. xDrip backfill sends about 30. */
  EYVO_XDRIP_REQUEST_LIMIT: limit(120),
  /** Failed authentications per address per 15 minutes. */
  EYVO_XDRIP_FAILURE_LIMIT: limit(30),
  /** Lookups per minute still allowed to an address over the failure limit. */
  EYVO_XDRIP_PROBE_LIMIT: limit(30),
  /** Failed or pending lookups of unrecognized digests per minute, all addresses. */
  EYVO_XDRIP_UNKNOWN_LIMIT: limit(600),
});

export interface XdripLimits {
  readonly requests: number;
  readonly failures: number;
  readonly probes: number;
  readonly unknown: number;
}

export function readXdripLimits(env: NodeJS.ProcessEnv): XdripLimits {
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
    probes: result.data.EYVO_XDRIP_PROBE_LIMIT,
    unknown: result.data.EYVO_XDRIP_UNKNOWN_LIMIT,
  };
}
