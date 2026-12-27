import {
  databaseOperation,
  type DatabaseSession,
} from "../../../infra/database/database.js";

export class GlucoseDeliveryExhaustRepository {
  constructor(private readonly db: Pick<DatabaseSession, "$executeRaw">) {}

  /**
   * Terminal state for a delivery whose last attempt was abandoned. False while
   * an attempt still owns it or when attempts remain.
   */
  async execute(id: string, now: Date, maxAttempts: number): Promise<boolean> {
    const count = await databaseOperation(
      () => this.db.$executeRaw`
        UPDATE glucose_outbox_deliveries
        SET status = 'failed', failed_at = ${now},
            error_code = 'ATTEMPTS_EXHAUSTED',
            attempt_token = NULL, attempt_expires_at = NULL,
            lease_token = NULL, lease_until = NULL
        WHERE id = ${id}::uuid
          AND status IN ('pending', 'published')
          AND attempts >= ${maxAttempts}
          AND (attempt_expires_at IS NULL OR attempt_expires_at <= ${now})
      `,
    );
    return count > 0;
  }
}
