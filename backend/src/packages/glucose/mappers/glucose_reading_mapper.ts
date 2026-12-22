import type { GlucoseReading, GlucoseUnit } from "../models/glucose_reading.js";

export const readingSelection = {
  id: true,
  externalId: true,
  measuredAt: true,
  value: true,
  unit: true,
  notes: true,
  createdAt: true,
} as const;

interface ReadingRow {
  readonly id: string;
  readonly externalId: string;
  readonly measuredAt: Date;
  readonly value: { toFixed(): string };
  readonly unit: string;
  readonly notes: string | null;
  readonly createdAt: Date;
}

export function toReading(row: ReadingRow): GlucoseReading {
  // The column's CHECK constraint limits unit to the two declared values.
  return {
    ...row,
    value: row.value.toFixed(),
    unit: row.unit as GlucoseUnit,
  };
}
