import type { Logger } from "pino";
import { readWorkerEnvironment } from "../infra/config/worker_environment.js";
import { createDatabase } from "../infra/database/database.js";
import { createRedisPublisher } from "../infra/events/redis_publisher.js";
import { errorSummary } from "../infra/observability/error_summary.js";
import {
  createJobConsumer,
  createJobPublisher,
} from "../infra/queue/job_queue.js";
import {
  createGlucoseDelivery,
  requeueGlucoseDeliveries,
} from "../packages/glucose/glucose_module.js";
import type { Clock } from "../shared/types/clock.js";

const QUEUE = "glucose-outbox";
const BATCH = 100;
const LEASE_MS = 30_000;
const REPORT_MS = 30_000;
const PURGE_MS = 60 * 60_000;
const PURGE_BATCH = 1000;
const PURGE_RETRY_MS = 60_000;
const DAY_MS = 24 * 60 * 60_000;

export async function startWorker(
  env: NodeJS.ProcessEnv,
  logger: Logger,
  clock: Clock = () => new Date(),
) {
  const config = readWorkerEnvironment(env);
  const db = createDatabase(config.DATABASE_URL);
  const counters = {
    published: 0,
    publishFailed: 0,
    processed: 0,
    retried: 0,
    failed: 0,
    skipped: 0,
    /** Attempts whose transition was refused: ownership had moved on. */
    stale: 0,
    errors: 0,
    redisErrors: 0,
  };
  const redisError = () => void counters.redisErrors++;
  const publisher = createJobPublisher(
    config.REDIS_URL,
    QUEUE,
    config.EYVO_QUEUE_PREFIX,
    redisError,
  );
  const fanout = createRedisPublisher(config.REDIS_URL, redisError);
  const channel = `${config.EYVO_QUEUE_PREFIX}:glucose.changed`;
  const delivery = createGlucoseDelivery(
    db.client,
    publisher,
    {
      notify: (notification) =>
        fanout.publish(channel, JSON.stringify(notification)),
    },
    {
      batch: BATCH,
      leaseMs: LEASE_MS,
      reconcileMs: config.EYVO_OUTBOX_RECONCILE_MS,
    },
    clock,
  );
  const consumer = createJobConsumer(
    config.REDIS_URL,
    QUEUE,
    config.EYVO_QUEUE_PREFIX,
    async (id) => {
      const outcome = await delivery.process(id).catch((error: unknown) => {
        // The event is published again by reconciliation.
        counters.errors++;
        logger.error(
          { deliveryId: id, ...errorSummary(error) },
          "delivery processing failed",
        );
        throw error;
      });
      counters[outcome === "retry" ? "retried" : outcome]++;
      if (outcome === "failed") {
        logger.error({ deliveryId: id }, "delivery failed permanently");
      }
    },
    redisError,
  );

  let stopping = false;
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> = Promise.resolve();
  let reportAt = 0;
  let purgeAt = 0;

  async function tick(): Promise<boolean> {
    const now = clock().getTime();
    const result = await delivery.dispatch();
    if (result.status === "published") counters.published += result.count;
    else counters.publishFailed += result.count;
    if (now >= purgeAt) {
      // A purge that fails must not take over every tick.
      purgeAt = now + PURGE_RETRY_MS;
      const removed = await delivery.purge(
        new Date(now - config.EYVO_OUTBOX_RETENTION_DAYS * DAY_MS),
        PURGE_BATCH,
      );
      // A full batch means there is backlog: continue on the next tick.
      purgeAt = removed < PURGE_BATCH ? now + PURGE_MS : now;
    }
    if (now >= reportAt) {
      reportAt = now + REPORT_MS;
      logger.info({ ...counters, ...(await delivery.stats()) }, "outbox");
    }
    return result.status === "published" && result.count === BATCH;
  }

  function schedule(delay: number) {
    if (stopping) return;
    timer = setTimeout(() => {
      running = tick().then(
        (more) => schedule(more ? 0 : config.EYVO_OUTBOX_POLL_MS),
        (error: unknown) => {
          counters.errors++;
          logger.error(errorSummary(error), "outbox tick failed");
          schedule(config.EYVO_OUTBOX_POLL_MS);
        },
      );
    }, delay);
  }

  schedule(0);
  logger.info("worker started");
  let closing: Promise<void> | undefined;
  return {
    counters,
    shutdown() {
      return (closing ??= (async () => {
        stopping = true;
        clearTimeout(timer);
        await running;
        await consumer.close();
        await publisher.close();
        fanout.close();
        logger.info(counters, "worker stopped");
        await db.close();
      })());
    },
  };
}

/** Operator command: puts permanently failed deliveries back in the outbox. */
export async function requeueFailed(
  env: NodeJS.ProcessEnv,
  logger: Logger,
  clock: Clock = () => new Date(),
): Promise<number> {
  const config = readWorkerEnvironment(env);
  const db = createDatabase(config.DATABASE_URL);
  try {
    const eventIds = await requeueGlucoseDeliveries(db.client, clock());
    logger.warn(
      { count: eventIds.length, eventIds },
      "failed deliveries requeued",
    );
    return eventIds.length;
  } finally {
    await db.close();
  }
}
