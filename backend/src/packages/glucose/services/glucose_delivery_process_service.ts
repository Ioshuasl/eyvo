import { randomInt, randomUUID } from "node:crypto";
import type { Clock } from "../../../shared/types/clock.js";
import {
  CHANGE_NOTIFIER,
  DELIVERY_MAX_ATTEMPTS,
  READING_CREATED,
  READING_CREATED_VERSION,
} from "../models/glucose_event.js";
import type {
  ChangeNotifier,
  DeliveryStore,
} from "../ports/glucose_delivery.js";

/** "stale": the effect ran but a newer attempt owns the delivery. */
export type DeliveryOutcome =
  "skipped" | "processed" | "retry" | "failed" | "stale";

const BACKOFF_BASE_MS = 2000;

export class GlucoseDeliveryProcessService {
  constructor(
    private readonly store: DeliveryStore,
    private readonly notifier: ChangeNotifier,
    private readonly reconcileMs: number,
    private readonly leaseMs: number,
    private readonly clock: Clock,
  ) {}

  /**
   * At least once: a crash after the announcement repeats it with the same
   * eventId and revision, which consumers must treat as the same change.
   */
  async execute(deliveryId: string): Promise<DeliveryOutcome> {
    const started = this.clock();
    const token = randomUUID();
    const delivery = await this.store.begin(deliveryId, {
      token,
      now: started,
      expiresAt: new Date(started.getTime() + this.leaseMs),
      reconcileAt: new Date(
        started.getTime() + Math.max(this.reconcileMs, this.leaseMs),
      ),
      maxAttempts: DELIVERY_MAX_ATTEMPTS,
    });
    if (!delivery) {
      const exhausted = await this.store.exhaust(
        deliveryId,
        started,
        DELIVERY_MAX_ATTEMPTS,
      );
      return exhausted ? "failed" : "skipped";
    }
    if (
      delivery.consumer !== CHANGE_NOTIFIER ||
      delivery.type !== READING_CREATED ||
      delivery.schemaVersion !== READING_CREATED_VERSION
    ) {
      const owned = await this.store.fail(
        deliveryId,
        token,
        this.clock(),
        "UNSUPPORTED_EVENT",
      );
      return owned ? "failed" : "stale";
    }
    try {
      await this.notifier.notify({
        version: 1,
        eventId: delivery.eventId,
        streamId: delivery.streamId,
        revision: delivery.streamVersion.toString(),
        occurredAt: delivery.occurredAt.toISOString(),
      });
    } catch {
      const now = this.clock();
      if (delivery.attempts >= DELIVERY_MAX_ATTEMPTS) {
        const owned = await this.store.fail(
          deliveryId,
          token,
          now,
          "NOTIFY_FAILED",
        );
        return owned ? "failed" : "stale";
      }
      const delay = BACKOFF_BASE_MS * 2 ** (delivery.attempts - 1);
      const owned = await this.store.retry(
        deliveryId,
        token,
        new Date(now.getTime() + delay + randomInt(delay / 4)),
        "NOTIFY_FAILED",
      );
      return owned ? "retry" : "stale";
    }
    const owned = await this.store.complete(deliveryId, token, this.clock());
    return owned ? "processed" : "stale";
  }
}
