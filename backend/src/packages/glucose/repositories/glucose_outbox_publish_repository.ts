import {
  databaseOperation,
  type DatabaseSession,
} from "../../../infra/database/database.js";

export class GlucoseOutboxPublishRepository {
  constructor(
    private readonly db: Pick<DatabaseSession, "glucoseOutboxDelivery">,
  ) {}

  /** The lease token protects a state that the worker changed meanwhile. */
  async execute(
    ids: readonly string[],
    leaseToken: string,
    now: Date,
    reconcileAt: Date,
  ): Promise<void> {
    await databaseOperation(() =>
      this.db.glucoseOutboxDelivery.updateMany({
        where: {
          id: { in: [...ids] },
          leaseToken,
          // An attempt may conclude the delivery before this confirmation.
          status: { in: ["pending", "published"] },
        },
        data: {
          status: "published",
          publishedAt: now,
          publishFailures: 0,
          nextAttemptAt: reconcileAt,
          leaseToken: null,
          leaseUntil: null,
        },
      }),
    );
  }
}
