import type { GlucoseReading } from "../models/glucose_reading.js";

export interface ReadingPosition {
  readonly id: string;
  readonly measuredAt: Date;
}

/** Half-open UTC interval [from, to). */
export interface ReadingInterval {
  readonly from: Date | null;
  readonly to: Date | null;
}

export interface CursorScope extends ReadingInterval {
  readonly ownerId: string;
  readonly limit: number;
}

export interface GlucoseSnapshotWork {
  indexReadings(
    scope: CursorScope,
    take: number,
    after: ReadingPosition | null,
  ): Promise<GlucoseReading[]>;
  showRevision(ownerId: string): Promise<bigint>;
}

/** Runs the reads of one page over a single view of the committed data. */
export type GlucoseSnapshot = <T>(
  read: (work: GlucoseSnapshotWork) => Promise<T>,
) => Promise<T>;

export interface GlucoseCursor {
  decode(cursor: string, scope: CursorScope, now: Date): ReadingPosition | null;
  encode(position: ReadingPosition, scope: CursorScope, now: Date): string;
}
