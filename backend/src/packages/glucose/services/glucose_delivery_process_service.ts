import { randomInt } from "node:crypto";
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

export type DeliveryOutcome = "skipped" | "processed" | "retry" | "failed";

const BACKOFF_BASE_MS = 2000;

export class GlucoseDeliveryProcessService {
  constructor(
    private readonly store: DeliveryStore,
    private readonly notifier: ChangeNotifier,
    private readonly reconcileMs: number,
    private readonly clock: Clock,
  ) {}

  /**
   * At least once: a crash after the announcement repeats it with the same
   * eventId and revision, which consumers must treat as the same change.
   */
  async execute(deliveryId: string): Promise<DeliveryOutcome> {
    const started = this.clock();
    const delivery = await this.store.begin(
      deliveryId,
      started,
      new Date(started.getTime() + this.reconcileMs),
    );
    if (!delivery) return "skipped";
    const code =
      delivery.consumer !== CHANGE_NOTIFIER ||
      delivery.type !== READING_CREATED ||
      delivery.schemaVersion !== READING_CREATED_VERSION
        ? "UNSUPPORTED_EVENT"
        : delivery.attempts > DELIVERY_MAX_ATTEMPTS
          ? "ATTEMPTS_EXHAUSTED"
          : null;
    if (code) {
      await this.store.fail(deliveryId, this.clock(), code);
      return "failed";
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
        await this.store.fail(deliveryId, now, "NOTIFY_FAILED");
        return "failed";
      }
      const delay = BACKOFF_BASE_MS * 2 ** (delivery.attempts - 1);
      await this.store.retry(
        deliveryId,
        new Date(now.getTime() + delay + randomInt(delay / 4)),
        "NOTIFY_FAILED",
      );
      return "retry";
    }
    await this.store.complete(deliveryId, this.clock());
    return "processed";
  }
}
