import type {
  GlucoseReading,
  GlucoseSourceKind,
  GlucoseUnit,
} from "../models/glucose_reading.js";

export const readingSelection = {
  id: true,
  externalId: true,
  measuredAt: true,
  value: true,
  unit: true,
  notes: true,
  trend: true,
  createdAt: true,
  source: { select: { kind: true } },
} as const;

interface ReadingRow {
  readonly id: string;
  readonly externalId: string;
  readonly measuredAt: Date;
  readonly value: { toFixed(): string };
  readonly unit: string;
  readonly notes: string | null;
  readonly trend: string | null;
  readonly createdAt: Date;
  readonly source: { readonly kind: string };
}

export function toReading(row: ReadingRow): GlucoseReading {
  // CHECK constraints limit unit and source kind to the declared values.
  return {
    ...row,
    source: row.source.kind as GlucoseSourceKind,
    value: row.value.toFixed(),
    unit: row.unit as GlucoseUnit,
  };
}
