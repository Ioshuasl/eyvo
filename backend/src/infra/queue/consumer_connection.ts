import { Redis, type RedisOptions } from "ioredis";

type Copy = Pick<Redis, "connect" | "disconnect"> & { options: RedisOptions };

/**
 * A connection that owns the copies made from it and can be closed for good.
 *
 * BullMQ duplicates the connection it receives to run its blocking fetch. When
 * Redis is lost, that loop calls connect() on its copy even after the worker
 * was closed, and the copy would then reconnect forever and keep the process
 * alive.
 */
export class ConsumerConnection extends Redis {
  private readonly copies: Copy[] = [];

  override duplicate: Redis["duplicate"] = (override) => {
    const copy = super.duplicate(override);
    this.copies.push(copy);
    return copy;
  };

  /** Disconnects this connection and its copies, which never open again. */
  retire(): void {
    for (const connection of [this, ...this.copies]) {
      connection.connect = () =>
        Promise.reject(new Error("Connection is closed."));
      connection.options.retryStrategy = () => null;
      connection.disconnect();
    }
  }
}
