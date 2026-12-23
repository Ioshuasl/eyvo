import {
  databaseOperation,
  type DatabaseSession,
} from "../../../infra/database/database.js";
import type { StartedDelivery } from "../ports/glucose_delivery.js";

export class GlucoseDeliveryBeginRepository {
  constructor(private readonly db: Pick<DatabaseSession, "$queryRaw">) {}

  /** Counts the attempt before the effect, so a crash is also counted. */
  async execute(
    id: string,
    now: Date,
    reconcileAt: Date,
  ): Promise<StartedDelivery | null> {
    const [delivery] = await databaseOperation(
      () => this.db.$queryRaw<StartedDelivery[]>`
        UPDATE glucose_outbox_deliveries AS delivery
        SET attempts = delivery.attempts + 1,
            status = 'published',
            published_at = COALESCE(delivery.published_at, ${now}),
            next_attempt_at = ${reconcileAt},
            lease_token = NULL,
            lease_until = NULL
        FROM glucose_outbox_events AS event
        WHERE delivery.id = ${id}::uuid
          AND event.id = delivery.event_id
          AND delivery.status IN ('pending', 'published')
        RETURNING delivery.id, delivery.attempts, delivery.consumer,
          event.id AS "eventId", event.type,
          event.schema_version AS "schemaVersion",
          event.stream_id AS "streamId",
          event.stream_version AS "streamVersion",
          event.occurred_at AS "occurredAt",
          event.correlation_id AS "correlationId"
      `,
    );
    return delivery ?? null;
  }
}
