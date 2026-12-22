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

export interface GlucoseCursor {
  decode(cursor: string, scope: CursorScope, now: Date): ReadingPosition | null;
  encode(position: ReadingPosition, scope: CursorScope, now: Date): string;
}
