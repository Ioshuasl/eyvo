import type { Clock } from "../../../shared/types/clock.js";
import {
  presentReading,
  type GlucoseReading,
} from "../models/glucose_reading.js";
import type {
  CursorScope,
  GlucoseCursor,
  ReadingPosition,
} from "../ports/glucose_page.js";

export class GlucoseIndexService {
  constructor(
    private readonly index: (
      scope: CursorScope,
      take: number,
      after: ReadingPosition | null,
    ) => Promise<GlucoseReading[]>,
    private readonly cursors: GlucoseCursor,
    private readonly clock: Clock,
  ) {}

  async execute(scope: CursorScope, cursor?: string) {
    const now = this.clock();
    const after = cursor ? this.cursors.decode(cursor, scope, now) : null;
    if (cursor && !after) return null;
    const readings = await this.index(scope, scope.limit + 1, after);
    const page = readings.slice(0, scope.limit);
    const last = page.at(-1);
    return {
      items: page.map(presentReading),
      nextCursor:
        last && readings.length > scope.limit
          ? this.cursors.encode(last, scope, now)
          : null,
    };
  }
}
