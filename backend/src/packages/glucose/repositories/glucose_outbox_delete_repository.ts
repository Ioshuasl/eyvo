import {
  databaseOperation,
  type DatabaseSession,
} from "../../../infra/database/database.js";

export class GlucoseOutboxDeleteRepository {
  constructor(private readonly db: Pick<DatabaseSession, "$executeRaw">) {}

  /** Retention: drops a bounded batch of events that already have a receipt. */
  execute(before: Date, take: number): Promise<number> {
    return databaseOperation(
      () => this.db.$executeRaw`
        DELETE FROM glucose_outbox_events
        WHERE id IN (
          SELECT event_id FROM glucose_outbox_deliveries
          WHERE status = 'processed' AND processed_at < ${before}
          LIMIT ${take}
        )
      `,
    );
  }
}
