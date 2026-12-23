import { createHash } from "node:crypto";

export type GlucoseUnit = "mg/dL" | "mmol/L";
export type GlucoseSourceKind = "manual" | "xdrip";

export interface GlucoseMeasurement {
  readonly externalId: string;
  readonly measuredAt: Date;
  /** Canonical decimal text, without insignificant zeros. */
  readonly value: string;
  readonly unit: GlucoseUnit;
  readonly notes: string | null;
}

export interface GlucoseReading extends GlucoseMeasurement {
  readonly id: string;
  readonly source: GlucoseSourceKind;
  readonly trend: string | null;
  readonly createdAt: Date;
}

export function canonicalDecimal(value: string): string {
  return value.includes(".") ? value.replace(/\.?0+$/, "") : value;
}

/** Identifies the content of a measurement, independently of its spelling. */
export function measurementDigest(measurement: GlucoseMeasurement): Buffer {
  return createHash("sha256")
    .update(
      JSON.stringify([
        measurement.externalId,
        measurement.measuredAt.toISOString(),
        measurement.value,
        measurement.unit,
        measurement.notes,
      ]),
    )
    .digest();
}

export function presentReading(reading: GlucoseReading) {
  return {
    id: reading.id,
    externalId: reading.externalId,
    source: reading.source,
    measuredAt: reading.measuredAt.toISOString(),
    value: reading.value,
    unit: reading.unit,
    trend: reading.trend,
    notes: reading.notes,
    createdAt: reading.createdAt.toISOString(),
  };
}
