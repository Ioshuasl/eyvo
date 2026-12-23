import {
  databaseOperation,
  type DatabaseSession,
} from "../../../infra/database/database.js";
import type { ClaimedDelivery } from "../ports/glucose_delivery.js";

export class GlucoseOutboxClaimRepository {
  constructor(private readonly db: Pick<DatabaseSession, "$queryRaw">) {}

  /** One statement: concurrent dispatchers skip each other's rows. */
  execute(
    now: Date,
    take: number,
    leaseToken: string,
    leaseUntil: Date,
  ): Promise<ClaimedDelivery[]> {
    return databaseOperation(
      () => this.db.$queryRaw<ClaimedDelivery[]>`
        UPDATE glucose_outbox_deliveries AS delivery
        SET lease_token = ${leaseToken}::uuid, lease_until = ${leaseUntil}
        WHERE delivery.id IN (
          SELECT id FROM glucose_outbox_deliveries
          WHERE status IN ('pending', 'published')
            AND next_attempt_at <= ${now}
            AND (lease_until IS NULL OR lease_until <= ${now})
          ORDER BY next_attempt_at
          LIMIT ${take}
          FOR UPDATE SKIP LOCKED
        )
        RETURNING delivery.id, delivery.publish_failures AS "publishFailures"
      `,
    );
  }
}
