import { Redis } from "ioredis";

/** Fire and forget fan-out. Redis Pub/Sub is not durable by design (ADR-008). */
export function createRedisPublisher(redisUrl: string, onError: () => void) {
  const connection = new Redis(redisUrl, {
    maxRetriesPerRequest: 1,
    commandTimeout: 2000,
  });
  connection.on("error", onError);
  return {
    async publish(channel: string, message: string): Promise<void> {
      await connection.publish(channel, message);
    },
    close(): void {
      connection.disconnect();
    },
  };
}
