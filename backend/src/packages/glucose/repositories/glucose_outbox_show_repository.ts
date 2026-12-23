import {
  databaseOperation,
  type DatabaseSession,
} from "../../../infra/database/database.js";
import type { OutboxStats } from "../ports/glucose_delivery.js";

export class GlucoseOutboxShowRepository {
  constructor(private readonly db: Pick<DatabaseSession, "$queryRaw">) {}

  async execute(now: Date): Promise<OutboxStats> {
    const [row] = await databaseOperation(
      () => this.db.$queryRaw<
        {
          pending: number;
          published: number;
          failed: number;
          oldest: Date | null;
        }[]
      >`
        SELECT count(*) FILTER (WHERE status = 'pending')::int AS pending,
               count(*) FILTER (WHERE status = 'published')::int AS published,
               count(*) FILTER (WHERE status = 'failed')::int AS failed,
               min(created_at) FILTER (
                 WHERE status IN ('pending', 'published')
               ) AS oldest
        FROM glucose_outbox_deliveries
        WHERE status <> 'processed'
      `,
    );
    return {
      pending: row?.pending ?? 0,
      published: row?.published ?? 0,
      failed: row?.failed ?? 0,
      oldestPendingMs: row?.oldest ? now.getTime() - row.oldest.getTime() : 0,
    };
  }
}
