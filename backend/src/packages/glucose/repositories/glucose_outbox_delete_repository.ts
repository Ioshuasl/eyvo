import {
  databaseOperation,
  type DatabaseSession,
} from "../../../infra/database/database.js";

export class GlucoseOutboxDeleteRepository {
  constructor(private readonly db: Pick<DatabaseSession, "$executeRaw">) {}

  /** Retention: drops a bounded batch of events that every consumer received. */
  execute(before: Date, take: number): Promise<number> {
    return databaseOperation(
      () => this.db.$executeRaw`
        DELETE FROM glucose_outbox_events
        WHERE id IN (
          SELECT DISTINCT done.event_id FROM glucose_outbox_deliveries AS done
          WHERE done.status = 'processed' AND done.processed_at < ${before}
            AND NOT EXISTS (
              SELECT 1 FROM glucose_outbox_deliveries AS other
              WHERE other.event_id = done.event_id
                AND other.status <> 'processed'
            )
          LIMIT ${take}
        )
      `,
    );
  }
}
