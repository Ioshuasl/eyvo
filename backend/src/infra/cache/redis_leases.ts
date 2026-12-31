import { createHash, randomUUID } from "node:crypto";
import { Redis } from "ioredis";
import { within } from "../../shared/utils/deadline.js";
import { DependencyUnavailable } from "../../shared/errors/dependency_unavailable.js";

const COMMAND_TIMEOUT_MS = 2000;
const MAX_RETRY_MS = 2000;

/** Redis time, so that instances with different clocks agree on expiry. */
const NOW = `
  local time = redis.call('TIME')
  local now = time[1] * 1000 + math.floor(time[2] / 1000)
  redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now)
`;
const ACQUIRE = `${NOW}
  if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[3]) then return 0 end
  redis.call('ZADD', KEYS[1], now + ARGV[2], ARGV[1])
  redis.call('PEXPIRE', KEYS[1], ARGV[2])
  return 1
`;
const RENEW = `${NOW}
  if not redis.call('ZSCORE', KEYS[1], ARGV[1]) then return 0 end
  redis.call('ZADD', KEYS[1], now + ARGV[2], ARGV[1])
  redis.call('PEXPIRE', KEYS[1], ARGV[2])
  return 1
`;

interface Lease {
  readonly key: string;
  readonly onLost: () => void;
}

/**
 * Counts what is held under a name across every instance. A lease expires by
 * itself when its process dies; while alive, the process renews it and gives
 * it up as soon as one renewal is not confirmed.
 */
export function createRedisLeases(
  redisUrl: string,
  settings: {
    readonly prefix: string;
    readonly limit: number;
    readonly ttlMs: number;
  },
  onError: () => void,
) {
  const { prefix, limit, ttlMs } = settings;
  const renewMs = Math.floor(ttlMs / 3);
  const connection = new Redis(redisUrl, {
    enableOfflineQueue: false,
    maxRetriesPerRequest: 0,
    commandTimeout: Math.min(COMMAND_TIMEOUT_MS, renewMs),
    // A connection cut without notice is replaced instead of timing out always.
    socketTimeout: COMMAND_TIMEOUT_MS,
    retryStrategy: (attempt) => Math.min(attempt * 100, MAX_RETRY_MS),
  });
  const held = new Map<string, Lease>();
  /** Released, but Redis did not confirm it: id to key and expiry. */
  const unconfirmed = new Map<string, { key: string; until: number }>();
  const releasing = new Set<Promise<void>>();

  function release(id: string, key: string): void {
    held.delete(id);
    const until = performance.now() + ttlMs;
    const running = connection.zrem(key, id).then(
      () => void unconfirmed.delete(id),
      () => void unconfirmed.set(id, { key, until }),
    );
    releasing.add(running);
    void running.finally(() => releasing.delete(running));
  }

  function lose(id: string): void {
    const lease = held.get(id);
    if (!lease) return;
    release(id, lease.key);
    lease.onLost();
  }

  async function renew(): Promise<void> {
    const now = performance.now();
    for (const [id, { until }] of unconfirmed) {
      if (until <= now) unconfirmed.delete(id);
    }
    if (held.size === 0) return;
    const leases = [...held];
    const pipeline = connection.pipeline();
    for (const [id, { key }] of leases) {
      pipeline.eval(RENEW, 1, key, id, ttlMs);
    }
    const replies = await pipeline.exec().catch(() => null);
    leases.forEach(([id], index) => {
      if (replies?.[index]?.[1] !== 1) lose(id);
    });
  }

  connection.on("error", onError);
  // Otherwise a session would find its places taken after a short outage.
  connection.on("ready", () => {
    for (const [id, { key }] of unconfirmed) release(id, key);
  });
  const timer = setInterval(() => void renew(), renewMs);
  timer.unref();

  return {
    async acquire(
      name: string,
      onLost: () => void,
    ): Promise<(() => void) | null> {
      const id = randomUUID();
      const digest = createHash("sha256").update(name).digest("base64url");
      const key = `${prefix}:lease:${digest}`;
      try {
        if ((await connection.eval(ACQUIRE, 1, key, id, ttlMs, limit)) !== 1) {
          return null;
        }
      } catch (error) {
        // Redis may have granted it before the reply was lost.
        release(id, key);
        throw new DependencyUnavailable({ cause: error });
      }
      held.set(id, { key, onLost });
      return () => {
        if (held.has(id)) release(id, key);
      };
    },
    async close(): Promise<void> {
      clearInterval(timer);
      for (const [id, { key }] of held) release(id, key);
      await within(Promise.all(releasing), COMMAND_TIMEOUT_MS).catch(
        () => undefined,
      );
      connection.disconnect();
    },
  };
}
