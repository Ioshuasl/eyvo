import {
  databaseOperation,
  type DatabaseSession,
} from "../../../infra/database/database.js";

export class GlucoseDeliveryFailRepository {
  constructor(
    private readonly db: Pick<DatabaseSession, "glucoseOutboxDelivery">,
  ) {}

  /** Terminal state, kept as the persisted dead letter queue. */
  async execute(
    id: string,
    token: string,
    now: Date,
    errorCode: string,
  ): Promise<boolean> {
    const { count } = await databaseOperation(() =>
      this.db.glucoseOutboxDelivery.updateMany({
        where: {
          id,
          attemptToken: token,
          status: { in: ["pending", "published"] },
        },
        data: {
          status: "failed",
          failedAt: now,
          errorCode,
          attemptToken: null,
          attemptExpiresAt: null,
        },
      }),
    );
    return count > 0;
  }
}
