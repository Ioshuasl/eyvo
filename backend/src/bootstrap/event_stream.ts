import type { ServerResponse } from "node:http";
import type { Logger } from "pino";
import { createRedisLeases } from "../infra/cache/redis_leases.js";
import { readStreamEnvironment } from "../infra/config/stream_environment.js";
import { createRedisSubscriber } from "../infra/events/redis_subscriber.js";
import { SseConnectionManager } from "../infra/http/streaming/sse/sse_connection_manager.js";
import type {
  StreamOutcome,
  StreamPublisher,
  StreamSubscription,
} from "../shared/contracts/stream.js";
import type { Clock } from "../shared/types/clock.js";

const REPORT_MS = 30_000;

export interface EventStream {
  readonly publisher: StreamPublisher;
  open(
    res: ServerResponse,
    subscription: StreamSubscription,
  ): Promise<StreamOutcome>;
  /** Sets who receives the messages; false means an invalid message. */
  receive(handler: (message: string) => boolean): void;
  onError(error: unknown): void;
}

/** Used where there is no Redis: everything else in the API still works. */
export const unavailableEventStream: EventStream = {
  publisher: { publish: () => undefined, interrupt: () => undefined },
  open: () => Promise.resolve("unavailable"),
  receive: () => undefined,
  onError: () => undefined,
};

/** Event streams of one API process and their dependencies on Redis. */
export function createEventStream(
  env: NodeJS.ProcessEnv,
  logger: Logger,
  clock: Clock = () => new Date(),
) {
  const config = readStreamEnvironment(env);
  if (!config.REDIS_URL) {
    logger.warn("REDIS_URL is missing: event streams are disabled");
    return { ...unavailableEventStream, close: () => Promise.resolve() };
  }
  const counters = {
    received: 0,
    invalid: 0,
    routingErrors: 0,
    subscriberLost: 0,
    subscriberRestored: 0,
    redisErrors: 0,
  };
  const redisError = () => void counters.redisErrors++;
  let handle: (message: string) => boolean = () => false;
  const leases = createRedisLeases(
    config.REDIS_URL,
    {
      prefix: `${config.EYVO_QUEUE_PREFIX}:stream`,
      limit: config.EYVO_STREAM_SESSION_LIMIT,
      ttlMs: config.EYVO_STREAM_LEASE_MS,
    },
    redisError,
  );
  const manager = new SseConnectionManager(
    {
      heartbeatMs: config.EYVO_STREAM_HEARTBEAT_MS,
      blockedMs: config.EYVO_STREAM_BLOCKED_MS,
      maxConnections: config.EYVO_STREAM_PROCESS_LIMIT,
      maxPerChannel: config.EYVO_STREAM_OWNER_LIMIT,
    },
    leases,
    () => subscriber.listening(),
    clock,
    (closed) => logger.info(closed, "stream closed"),
  );
  const subscriber = createRedisSubscriber(
    config.REDIS_URL,
    `${config.EYVO_QUEUE_PREFIX}:glucose.changed`,
    {
      message: (message) => {
        counters.received++;
        if (!handle(message)) counters.invalid++;
      },
      lost: () => {
        counters.subscriberLost++;
        logger.warn("event subscription lost");
        manager.closeAll("events_unavailable");
      },
      restored: () => {
        counters.subscriberRestored++;
        logger.info("event subscription ready");
      },
      error: redisError,
    },
  );
  const stats = () => ({
    active: manager.active,
    ...counters,
    ...manager.counters,
  });
  const report = setInterval(() => logger.info(stats(), "streams"), REPORT_MS);
  report.unref();
  let closing: Promise<void> | undefined;
  return {
    publisher: manager,
    open: (res: ServerResponse, subscription: StreamSubscription) =>
      manager.open(res, subscription),
    receive: (handler: (message: string) => boolean) => void (handle = handler),
    onError: () => void counters.routingErrors++,
    stats,
    listening: () => subscriber.listening(),
    /** Ends the streams first and what they depend on afterwards. */
    close(): Promise<void> {
      return (closing ??= (async () => {
        clearInterval(report);
        await manager.stop();
        await leases.close();
        subscriber.close();
        logger.info(stats(), "streams stopped");
      })());
    },
  };
}
