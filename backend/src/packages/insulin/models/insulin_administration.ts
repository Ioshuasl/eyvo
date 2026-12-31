import { createHash } from "node:crypto";

// The CHECK constraints of insulin_administrations repeat these values.
export const INSULIN_TYPES = [
  "rapid_acting",
  "short_acting",
  "intermediate_acting",
  "long_acting",
  "premixed",
  "other",
] as const;
export const INSULIN_UNITS = ["U"] as const;
export const INSULIN_METHODS = ["pump", "pen", "syringe", "other"] as const;
export const INSULIN_ROUTES = [
  "subcutaneous",
  "intramuscular",
  "intravenous",
  "other",
] as const;

export type InsulinType = (typeof INSULIN_TYPES)[number];
export type InsulinUnit = (typeof INSULIN_UNITS)[number];
export type InsulinMethod = (typeof INSULIN_METHODS)[number];
export type InsulinRoute = (typeof INSULIN_ROUTES)[number];

/** What the owner declares about a dose that was effectively administered. */
export interface InsulinAdministrationEntry {
  readonly externalId: string;
  readonly administeredAt: Date;
  readonly insulinType: InsulinType;
  /** Canonical decimal text, without insignificant zeros. */
  readonly dose: string;
  readonly unit: InsulinUnit;
  readonly method: InsulinMethod;
  /** Null when it was not informed. */
  readonly route: InsulinRoute | null;
  readonly notes: string | null;
}

export interface InsulinAdministration extends InsulinAdministrationEntry {
  readonly id: string;
  readonly createdAt: Date;
}

export function canonicalDecimal(value: string): string {
  return value.includes(".") ? value.replace(/\.?0+$/, "") : value;
}

/** Identifies the content of an entry, independently of its spelling. */
export function administrationDigest(
  entry: InsulinAdministrationEntry,
): Buffer {
  return createHash("sha256")
    .update(
      JSON.stringify([
        entry.externalId,
        entry.administeredAt.toISOString(),
        entry.insulinType,
        entry.dose,
        entry.unit,
        entry.method,
        entry.route,
        entry.notes,
      ]),
    )
    .digest();
}

export function presentAdministration(administration: InsulinAdministration) {
  return {
    id: administration.id,
    externalId: administration.externalId,
    administeredAt: administration.administeredAt.toISOString(),
    insulinType: administration.insulinType,
    dose: administration.dose,
    unit: administration.unit,
    method: administration.method,
    route: administration.route,
    notes: administration.notes,
    createdAt: administration.createdAt.toISOString(),
  };
}
