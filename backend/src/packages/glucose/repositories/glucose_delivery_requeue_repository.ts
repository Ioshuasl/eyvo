import {
  databaseOperation,
  type DatabaseSession,
} from "../../../infra/database/database.js";

export class GlucoseDeliveryRequeueRepository {
  constructor(private readonly db: Pick<DatabaseSession, "$queryRaw">) {}

  /** Operator reprocessing: keeps the eventId and counts every requeue. */
  async execute(now: Date): Promise<string[]> {
    const rows = await databaseOperation(
      () => this.db.$queryRaw<{ eventId: string }[]>`
        UPDATE glucose_outbox_deliveries
        SET status = 'pending', attempts = 0, publish_failures = 0,
            reprocess_count = reprocess_count + 1, next_attempt_at = ${now},
            failed_at = NULL, error_code = NULL,
            lease_token = NULL, lease_until = NULL,
            attempt_token = NULL, attempt_expires_at = NULL
        WHERE status = 'failed'
        RETURNING event_id AS "eventId"
      `,
    );
    return rows.map((row) => row.eventId);
  }
}
