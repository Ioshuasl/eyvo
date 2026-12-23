import {
  databaseOperation,
  type DatabaseSession,
} from "../../../infra/database/database.js";

export class GlucoseDeliveryRetryRepository {
  constructor(
    private readonly db: Pick<DatabaseSession, "glucoseOutboxDelivery">,
  ) {}

  async execute(id: string, retryAt: Date, errorCode: string): Promise<void> {
    await databaseOperation(() =>
      this.db.glucoseOutboxDelivery.updateMany({
        where: { id, status: { in: ["pending", "published"] } },
        data: { status: "pending", nextAttemptAt: retryAt, errorCode },
      }),
    );
  }
}
