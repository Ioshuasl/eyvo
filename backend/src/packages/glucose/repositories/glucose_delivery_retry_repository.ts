import {
  databaseOperation,
  type DatabaseSession,
} from "../../../infra/database/database.js";

export class GlucoseDeliveryRetryRepository {
  constructor(
    private readonly db: Pick<DatabaseSession, "glucoseOutboxDelivery">,
  ) {}

  async execute(
    id: string,
    token: string,
    retryAt: Date,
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
          status: "pending",
          nextAttemptAt: retryAt,
          errorCode,
          attemptToken: null,
          attemptExpiresAt: null,
        },
      }),
    );
    return count > 0;
  }
}
