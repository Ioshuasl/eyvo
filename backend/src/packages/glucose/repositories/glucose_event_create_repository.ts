import type { DatabaseSession } from "../../../infra/database/database.js";
import { CHANGE_NOTIFIER, type GlucoseEvent } from "../models/glucose_event.js";

export class GlucoseEventCreateRepository {
  constructor(
    private readonly db: Pick<
      DatabaseSession,
      "glucoseOutboxEvent" | "glucoseOutboxDelivery"
    >,
  ) {}

  async execute(events: readonly GlucoseEvent[], now: Date): Promise<void> {
    await this.db.glucoseOutboxEvent.createMany({
      data: events.map((event) => ({ ...event, createdAt: now })),
    });
    await this.db.glucoseOutboxDelivery.createMany({
      data: events.map((event) => ({
        eventId: event.id,
        consumer: CHANGE_NOTIFIER,
        nextAttemptAt: now,
        createdAt: now,
      })),
    });
  }
}
