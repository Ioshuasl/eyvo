import type { GlucoseReading } from "../models/glucose_reading.js";

export interface SyncScope {
  readonly ownerId: string;
  readonly limit: number;
}

export interface SyncPosition {
  /** Last revision already delivered. */
  readonly after: bigint;
  /** Last revision of the round in progress; null starts a new round. */
  readonly ceiling: bigint | null;
}

/** Revisions in (after, ceiling]. */
export interface RevisionRange {
  readonly after: bigint;
  readonly ceiling: bigint;
}

export interface RevisedReading {
  readonly reading: GlucoseReading;
  readonly revision: bigint;
}

export interface GlucoseSyncWork {
  showRevision(ownerId: string): Promise<bigint>;
  /** Readings of the range, by ascending revision. */
  synchronizeReadings(
    ownerId: string,
    range: RevisionRange,
    take: number,
  ): Promise<RevisedReading[]>;
}

/** Runs the reads of one page over a single view of the committed data. */
export type GlucoseSyncSnapshot = <T>(
  read: (work: GlucoseSyncWork) => Promise<T>,
) => Promise<T>;

export interface SyncCursor {
  decode(cursor: string, scope: SyncScope, now: Date): SyncPosition | null;
  encode(position: SyncPosition, scope: SyncScope, now: Date): string;
}
