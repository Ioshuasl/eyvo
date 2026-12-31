import type { Clock } from "../../../shared/types/clock.js";
import { presentReading } from "../models/glucose_reading.js";
import type {
  CursorScope,
  GlucoseCursor,
  GlucoseSnapshot,
} from "../ports/glucose_page.js";

export class GlucoseIndexService {
  constructor(
    private readonly snapshot: GlucoseSnapshot,
    private readonly cursors: GlucoseCursor,
    private readonly clock: Clock,
  ) {}

  async execute(scope: CursorScope, cursor?: string) {
    const now = this.clock();
    const after = cursor ? this.cursors.decode(cursor, scope, now) : null;
    if (cursor && !after) return null;
    // One connection: the reads of a transaction run one after the other.
    const { readings, revision } = await this.snapshot(async (work) => ({
      readings: await work.indexReadings(scope, scope.limit + 1, after),
      revision: await work.showRevision(scope.ownerId),
    }));
    const page = readings.slice(0, scope.limit);
    const last = page.at(-1);
    return {
      items: page.map(presentReading),
      revision: revision.toString(),
      nextCursor:
        last && readings.length > scope.limit
          ? this.cursors.encode(last, scope, now)
          : null,
    };
  }
}
