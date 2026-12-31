import type { InsulinAdministration } from "../models/insulin_administration.js";

export interface AdministrationPosition {
  readonly id: string;
  readonly administeredAt: Date;
}

/** Half-open UTC interval [from, to) of one owner. */
export interface CursorScope {
  readonly ownerId: string;
  readonly limit: number;
  readonly from: Date | null;
  readonly to: Date | null;
}

export type IndexAdministrations = (
  scope: CursorScope,
  take: number,
  after: AdministrationPosition | null,
) => Promise<InsulinAdministration[]>;

export interface InsulinCursor {
  decode(
    cursor: string,
    scope: CursorScope,
    now: Date,
  ): AdministrationPosition | null;
  encode(
    position: AdministrationPosition,
    scope: CursorScope,
    now: Date,
  ): string;
}
