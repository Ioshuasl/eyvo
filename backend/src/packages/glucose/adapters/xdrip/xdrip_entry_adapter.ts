import type { ImportedMeasurement } from "../../ports/glucose_ingest.js";

/** xDrip marks sensor errors with 38 and never reports glucose below 39 mg/dL. */
const HIGHEST_ERROR_VALUE = 38;
const MAX_VALUE = 99_999_999; // numeric(12,4), a column bound and not a clinical one
const MIN_DATE = Date.UTC(1900, 0, 1);
const MAX_DATE = Date.UTC(9999, 11, 31);
const TRENDS = new Set([
  "NONE",
  "DoubleUp",
  "SingleUp",
  "FortyFiveUp",
  "Flat",
  "FortyFiveDown",
  "SingleDown",
  "DoubleDown",
  "NOT_COMPUTABLE",
  "RATE_OUT_OF_RANGE",
]);

export interface AdaptedEntries {
  readonly measurements: ImportedMeasurement[];
  /** Entries of another type (fingerstick "mbg", calibration "cal"). */
  readonly ignored: number;
  /** Sensor error markers, which are not glucose values. */
  readonly sensorError: number;
  readonly rejected: number;
}

function trendOf(direction: unknown): string | null {
  if (typeof direction !== "string") return null;
  const name = direction.replaceAll(" ", "_");
  return TRENDS.has(name) ? name : null;
}

/** Translates the Nightscout v1 "entries" array that xDrip+ uploads. */
export function adaptEntries(entries: readonly unknown[]): AdaptedEntries {
  const measurements: ImportedMeasurement[] = [];
  let ignored = 0;
  let sensorError = 0;
  let rejected = 0;
  for (const entry of entries) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      rejected++;
      continue;
    }
    const { type, date, sgv, direction } = entry as Record<string, unknown>;
    if (type !== undefined && type !== "sgv") {
      ignored++;
    } else if (
      typeof date !== "number" ||
      !Number.isSafeInteger(date) ||
      date < MIN_DATE ||
      date > MAX_DATE ||
      typeof sgv !== "number" ||
      !Number.isSafeInteger(sgv) ||
      sgv < 0 ||
      sgv > MAX_VALUE
    ) {
      rejected++;
    } else if (sgv <= HIGHEST_ERROR_VALUE) {
      sensorError++;
    } else {
      measurements.push({
        // Nightscout identifies an entry by its type and instant.
        externalId: `sgv:${date}`,
        measuredAt: new Date(date),
        value: String(sgv),
        unit: "mg/dL",
        trend: trendOf(direction),
      });
    }
  }
  return { measurements, ignored, sensorError, rejected };
}
