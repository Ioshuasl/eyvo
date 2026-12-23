import { Queue, Worker } from "bullmq";
import { Redis } from "ioredis";
import { within } from "./redis_deadline.js";

const COMMAND_TIMEOUT_MS = 2000;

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
  const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
  connection.on("error", onError);
  const worker = new Worker<{ id: string }>(
    name,
    (job) => handle(job.data.id),
    { connection, prefix, concurrency: 4 },
  );
  worker.on("error", onError);
  return {
    ready: () => worker.waitUntilReady(),
    /** Drains active jobs for a bounded time, then gives up on them. */
    async close(): Promise<void> {
      // With Redis unreachable close() never settles, and neither does a second
      // call to it: the sockets are dropped instead.
      await within(worker.close(), 5000).catch(() =>
        within(worker.disconnect(), COMMAND_TIMEOUT_MS).catch(() => undefined),
      );
      connection.disconnect();
    },
  };
}
