import type { DatabaseSession } from "../../../infra/database/database.js";
import type { ReceivedSensorState } from "../ports/glucose_ingest.js";

export class GlucoseSensorStateCreateRepository {
  constructor(
    private readonly db: Pick<DatabaseSession, "glucoseSensorState">,
  ) {}

  /** Returns how many were new; a resent code at the same instant is kept once. */
  async execute(states: readonly ReceivedSensorState[]): Promise<number> {
    const { count } = await this.db.glucoseSensorState.createMany({
      data: states.map((state) => ({
        ...state,
        createdAt: state.receivedAt,
      })),
      skipDuplicates: true,
    });
    return count;
  }
}
