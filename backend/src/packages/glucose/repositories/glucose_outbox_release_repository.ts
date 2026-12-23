import {
  databaseOperation,
  type DatabaseSession,
} from "../../../infra/database/database.js";

export class GlucoseOutboxReleaseRepository {
  constructor(
    private readonly db: Pick<DatabaseSession, "glucoseOutboxDelivery">,
  ) {}

  async execute(
    ids: readonly string[],
    leaseToken: string,
    retryAt: Date,
  ): Promise<void> {
    await databaseOperation(() =>
      this.db.glucoseOutboxDelivery.updateMany({
        where: { id: { in: [...ids] }, leaseToken },
        data: {
          publishFailures: { increment: 1 },
          nextAttemptAt: retryAt,
          leaseToken: null,
          leaseUntil: null,
        },
      }),
    );
  }
}
