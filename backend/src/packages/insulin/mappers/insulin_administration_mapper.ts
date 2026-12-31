import type {
  InsulinAdministration,
  InsulinMethod,
  InsulinRoute,
  InsulinType,
  InsulinUnit,
} from "../models/insulin_administration.js";

export const administrationSelection = {
  id: true,
  externalId: true,
  administeredAt: true,
  insulinType: true,
  dose: true,
  unit: true,
  method: true,
  route: true,
  notes: true,
  createdAt: true,
} as const;

interface AdministrationRow {
  readonly id: string;
  readonly externalId: string;
  readonly administeredAt: Date;
  readonly insulinType: string;
  readonly dose: { toFixed(): string };
  readonly unit: string;
  readonly method: string;
  readonly route: string | null;
  readonly notes: string | null;
  readonly createdAt: Date;
}

export function toAdministration(
  row: AdministrationRow,
): InsulinAdministration {
  // CHECK constraints limit these columns to the declared values.
  return {
    ...row,
    insulinType: row.insulinType as InsulinType,
    dose: row.dose.toFixed(),
    unit: row.unit as InsulinUnit,
    method: row.method as InsulinMethod,
    route: row.route as InsulinRoute | null,
  };
}
