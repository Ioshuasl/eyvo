import {
  databaseOperation,
  type DatabaseSession,
} from "../../../infra/database/database.js";

export class GlucoseDeliveryCompleteRepository {
  constructor(
    private readonly db: Pick<DatabaseSession, "glucoseOutboxDelivery">,
  ) {}

  /** The receipt. Only the first completion is kept. */
  async execute(id: string, now: Date): Promise<void> {
    await databaseOperation(() =>
      this.db.glucoseOutboxDelivery.updateMany({
        where: { id, status: { in: ["pending", "published"] } },
        data: { status: "processed", processedAt: now, errorCode: null },
      }),
    );
  }
}
