import { z } from "zod";
import { bounded, queuePrefix, redisUrl } from "./fields.js";

const environment = z.object({
  DATABASE_URL: z
    .url({ protocol: /^postgres(ql)?$/ })
    .refine((s) => !!URL.parse(s)?.hostname),
  REDIS_URL: redisUrl,
  EYVO_QUEUE_PREFIX: queuePrefix,
  EYVO_OUTBOX_POLL_MS: bounded(50, 60_000, 1000),
  EYVO_OUTBOX_RECONCILE_MS: bounded(500, 3_600_000, 60_000),
  EYVO_OUTBOX_RETENTION_DAYS: bounded(1, 365, 7),
});

export function readWorkerEnvironment(input: NodeJS.ProcessEnv) {
  const result = environment.safeParse(input);
  if (!result.success)
    throw new Error(
      "Invalid configuration: " +
        result.error.issues.map((i) => i.path.join(".")).join(", "),
    );
  return result.data;
}
