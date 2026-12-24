import {
  databaseOperation,
  type DatabaseSession,
} from "../../../infra/database/database.js";
import type {
  AttemptAdmission,
  StartedDelivery,
} from "../ports/glucose_delivery.js";

export class GlucoseDeliveryBeginRepository {
  constructor(private readonly db: Pick<DatabaseSession, "$queryRaw">) {}

  /**
   * One statement admits one attempt: the row lock makes a concurrent caller
   * re-evaluate the condition and find the delivery owned. The attempt is
   * counted before the effect, so a crash is also counted.
   */
  async execute(
    id: string,
    admission: AttemptAdmission,
  ): Promise<StartedDelivery | null> {
    const { token, now, expiresAt, reconcileAt, maxAttempts } = admission;
    const [delivery] = await databaseOperation(
      () => this.db.$queryRaw<StartedDelivery[]>`
        UPDATE glucose_outbox_deliveries AS delivery
        SET attempts = delivery.attempts + 1,
            status = 'published',
            published_at = COALESCE(delivery.published_at, ${now}),
            next_attempt_at = ${reconcileAt},
            attempt_token = ${token}::uuid,
            attempt_expires_at = ${expiresAt},
            lease_token = NULL,
            lease_until = NULL
        FROM glucose_outbox_events AS event
        WHERE delivery.id = ${id}::uuid
          AND event.id = delivery.event_id
          AND delivery.status IN ('pending', 'published')
          -- A retry waits for its backoff even if a stale job arrives early.
          AND (delivery.status = 'published' OR delivery.next_attempt_at <= ${now})
          AND (delivery.attempt_expires_at IS NULL OR delivery.attempt_expires_at <= ${now})
          AND delivery.attempts < ${maxAttempts}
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
