import { Queue, Worker } from "bullmq";
import { Redis } from "ioredis";
import { ConsumerConnection } from "./consumer_connection.js";
import { within } from "../../shared/utils/deadline.js";

const COMMAND_TIMEOUT_MS = 2000;
const DRAIN_TIMEOUT_MS = 5000;

/** Publishes jobs that carry only an opaque id, which is also the job id. */
export function createJobPublisher(
  redisUrl: string,
  name: string,
  prefix: string,
  onError: () => void,
) {
  const connection = new Redis(redisUrl, {
    maxRetriesPerRequest: 1,
    commandTimeout: COMMAND_TIMEOUT_MS,
  });
  connection.on("error", onError);
  const queue = new Queue(name, { connection, prefix });
  queue.on("error", onError);
  return {
    async publish(ids: readonly string[]): Promise<void> {
      await within(
        queue.addBulk(
          ids.map((id) => ({
            name,
            data: { id },
            // Retries are counted in PostgreSQL, not by the queue.
            opts: {
              jobId: id,
              attempts: 1,
              removeOnComplete: true,
              removeOnFail: true,
            },
          })),
        ),
        COMMAND_TIMEOUT_MS,
      );
    },
    async close(): Promise<void> {
      // A broken connection must not hold the shutdown.
      await within(queue.close(), COMMAND_TIMEOUT_MS).catch(() => undefined);
      connection.disconnect();
    },
  };
}

export function createJobConsumer(
  redisUrl: string,
  name: string,
  prefix: string,
  handle: (id: string) => Promise<void>,
  onError: () => void,
) {
  const connection = new ConsumerConnection(redisUrl, {
    maxRetriesPerRequest: null,
  });
  connection.on("error", onError);
  // Jobs whose outcome is not yet recorded in Redis.
  const active = new Set<string>();
  let drained: (() => void) | undefined;
  const settle = (job?: { id?: string }) => {
    active.delete(job?.id ?? "");
    if (active.size === 0) drained?.();
  };
  const worker = new Worker<{ id: string }>(
    name,
    (job) => {
      active.add(job.id ?? "");
      return handle(job.data.id);
    },
    { connection, prefix, concurrency: 4 },
  );
  worker.on("error", onError);
  worker.on("completed", settle);
  worker.on("failed", settle);
  return {
    ready: () => worker.waitUntilReady(),
    /**
     * Drains active jobs for a bounded time, then gives up on them.
     *
     * The graceful worker.close() must not be used: it waits for BullMQ's fetch
     * loop, which can hang for good once Redis is lost and then leaves the lock
     * renewal timer keeping the process alive. A forced close does not wait for
     * that loop, so the drain happens here first. The loop may still try to
     * reopen its connection afterwards, which retire() refuses.
     */
    async close(): Promise<void> {
      const bounded = (run: Promise<unknown>, ms: number) =>
        within(run, ms).catch(() => undefined);
      await bounded(worker.pause(true), COMMAND_TIMEOUT_MS);
      if (active.size > 0) {
        await bounded(
          new Promise<void>((resolve) => (drained = resolve)),
          DRAIN_TIMEOUT_MS,
        );
      }
      await bounded(worker.close(true), COMMAND_TIMEOUT_MS);
      connection.retire();
    },
  };
}
