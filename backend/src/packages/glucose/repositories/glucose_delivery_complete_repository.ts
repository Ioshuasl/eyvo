import {
  databaseOperation,
  type DatabaseSession,
} from "../../../infra/database/database.js";

export class GlucoseDeliveryCompleteRepository {
  constructor(
    private readonly db: Pick<DatabaseSession, "glucoseOutboxDelivery">,
  ) {}

  /** The receipt, written only by the attempt that still owns the delivery. */
  async execute(id: string, token: string, now: Date): Promise<boolean> {
    const { count } = await databaseOperation(() =>
      this.db.glucoseOutboxDelivery.updateMany({
        where: {
          id,
          attemptToken: token,
          status: { in: ["pending", "published"] },
        },
        data: {
          status: "processed",
          processedAt: now,
          errorCode: null,
          attemptToken: null,
          attemptExpiresAt: null,
        },
      }),
    );
    return count > 0;
  }
}
