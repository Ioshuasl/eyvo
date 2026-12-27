import { Redis } from "ioredis";

const COMMAND_TIMEOUT_MS = 2000;
const PING_MS = 5000;
const MAX_RETRY_MS = 2000;

export interface SubscriberEvents {
  readonly message: (message: string) => void;
  /** Messages may have been missed from now on. */
  readonly lost: () => void;
  readonly restored: () => void;
  readonly error: () => void;
}

/**
 * One connection per process listening to a channel. Pub/Sub keeps nothing, so
 * whoever depends on it must know when it is not listening.
 */
export function createRedisSubscriber(
  redisUrl: string,
  channel: string,
  events: SubscriberEvents,
) {
  let listening = false;
  let closed = false;
  /** Distinguishes connections: an old reply says nothing about a new one. */
  let generation = 0;
  const connection = new Redis(redisUrl, {
    autoResubscribe: false,
    enableOfflineQueue: false,
    commandTimeout: COMMAND_TIMEOUT_MS,
    retryStrategy: (attempt) => Math.min(attempt * 100, MAX_RETRY_MS),
  });
  const lose = () => {
    generation++;
    if (!listening) return;
    listening = false;
    if (!closed) events.lost();
  };
  const restart = () => {
    lose();
    if (!closed) connection.disconnect(true);
  };
  connection.on("error", events.error);
  connection.on("close", lose);
  connection.on("message", (_channel, message) => events.message(message));
  connection.on("ready", () => {
    const current = generation;
    connection.subscribe(channel).then(
      () => {
        if (closed || current !== generation) return;
        listening = true;
        events.restored();
      },
      () => {
        if (current === generation) restart();
      },
    );
  });
  // A connection cut without notice would otherwise stay silent forever.
  const ping = setInterval(() => {
    if (!listening) return;
    const current = generation;
    connection.ping().catch(() => {
      if (current === generation) restart();
    });
  }, PING_MS);
  ping.unref();
  return {
    listening: () => listening,
    close(): void {
      closed = true;
      listening = false;
      clearInterval(ping);
      connection.disconnect();
    },
  };
}
