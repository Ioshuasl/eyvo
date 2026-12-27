import { randomUUID } from "node:crypto";
import type { Clock } from "../../../shared/types/clock.js";
import type { DeliveryQueue, OutboxClaim } from "../ports/glucose_delivery.js";

export interface DispatchSettings {
  readonly batch: number;
  readonly leaseMs: number;
  /** Without a receipt after this long, the delivery is published again. */
  readonly reconcileMs: number;
}

export type DispatchResult =
  | { status: "published"; count: number }
  | { status: "unavailable"; count: number };

const MAX_PUBLISH_BACKOFF_MS = 30_000;

export class GlucoseOutboxDispatchService {
  constructor(
    private readonly outbox: OutboxClaim,
    private readonly queue: DeliveryQueue,
    private readonly settings: DispatchSettings,
    private readonly clock: Clock,
  ) {}

  /** Claims in one short statement, then enqueues outside any transaction. */
  async execute(): Promise<DispatchResult> {
    const token = randomUUID();
    const claimedAt = this.clock();
    const claimed = await this.outbox.claim(
      claimedAt,
      this.settings.batch,
      token,
      new Date(claimedAt.getTime() + this.settings.leaseMs),
    );
    if (claimed.length === 0) return { status: "published", count: 0 };
    const ids = claimed.map((delivery) => delivery.id);
    try {
      await this.queue.publish(ids);
    } catch {
      const failures = Math.max(
        ...claimed.map((delivery) => delivery.publishFailures),
      );
      const delay = Math.min(1000 * 2 ** failures, MAX_PUBLISH_BACKOFF_MS);
      await this.outbox.release(
        ids,
        token,
        new Date(this.clock().getTime() + delay),
      );
      return { status: "unavailable", count: ids.length };
    }
    const now = this.clock();
    await this.outbox.markPublished(
      ids,
      token,
      now,
      new Date(now.getTime() + this.settings.reconcileMs),
    );
    return { status: "published", count: ids.length };
  }
}
