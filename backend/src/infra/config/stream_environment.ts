import { z } from "zod";
import { bounded, queuePrefix, redisUrl } from "./fields.js";

const environment = z.object({
  /** Without it the API works and refuses event streams. */
  REDIS_URL: redisUrl.optional(),
  EYVO_QUEUE_PREFIX: queuePrefix,
  EYVO_STREAM_HEARTBEAT_MS: bounded(100, 60_000, 20_000),
  EYVO_STREAM_BLOCKED_MS: bounded(100, 60_000, 10_000),
  EYVO_STREAM_SESSION_LIMIT: bounded(1, 20, 3),
  EYVO_STREAM_OWNER_LIMIT: bounded(1, 1000, 15),
  EYVO_STREAM_PROCESS_LIMIT: bounded(1, 10_000, 500),
  EYVO_STREAM_LEASE_MS: bounded(1000, 300_000, 30_000),
});

export function readStreamEnvironment(input: NodeJS.ProcessEnv) {
  const result = environment.safeParse(input);
  if (!result.success)
    throw new Error(
      "Invalid configuration: " +
        result.error.issues.map((i) => i.path.join(".")).join(", "),
    );
  return result.data;
}
