import type { DatabaseSession } from "../../../infra/database/database.js";

export class InsulinOwnerLockRepository {
  constructor(private readonly db: Pick<DatabaseSession, "$executeRaw">) {}

  /** PostgreSQL releases the lock when the transaction ends. */
  async execute(ownerId: string): Promise<void> {
    await this.db.$executeRaw`
      SELECT pg_advisory_xact_lock(hashtextextended(${`insulin:${ownerId}`}, 0))
    `;
  }
}
