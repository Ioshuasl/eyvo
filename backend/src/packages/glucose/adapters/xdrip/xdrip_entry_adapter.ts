import type {
  ImportedMeasurement,
  ImportedSensorState,
} from "../../ports/glucose_ingest.js";

/**
 * Below 39 xDrip does not upload glucose values but internal codes. 38 is both
 * its calculation error marker and the LOW of one sensor path, and the payload
 * cannot tell them apart (docs/Implementation/Eyvo-F3.1.md).
 */
const HIGHEST_SPECIAL_CODE = 38;
const DOUBLE_MEANING_CODE = 38;
const DEVICE_LENGTH = 128;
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
  /** Special codes, which are not glucose values. */
  readonly states: ImportedSensorState[];
  readonly rejected: number;
}

function trendOf(direction: unknown): string | null {
  if (typeof direction !== "string") return null;
  const name = direction.replaceAll(" ", "_");
  return TRENDS.has(name) ? name : null;
}

/** Provenance only: printable text, bounded. */
function deviceOf(device: unknown): string | null {
  if (typeof device !== "string") return null;
  const text = device.replace(/[^\x20-\x7e]/g, "").slice(0, DEVICE_LENGTH);
  return text.trim() || null;
}

/** Translates the Nightscout v1 "entries" array that xDrip+ uploads. */
export function adaptEntries(entries: readonly unknown[]): AdaptedEntries {
  const measurements: ImportedMeasurement[] = [];
  let ignored = 0;
  const states: ImportedSensorState[] = [];
  let rejected = 0;
  for (const entry of entries) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      rejected++;
      continue;
    }
    const { type, date, sgv, direction, device } = entry as Record<
      string,
      unknown
    >;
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
    } else if (sgv <= HIGHEST_SPECIAL_CODE) {
      states.push({
        externalId: `sgv:${date}`,
        measuredAt: new Date(date),
        code: sgv,
        classification:
          sgv === DOUBLE_MEANING_CODE ? "ambiguous" : "undetermined",
        device: deviceOf(device),
        trend: trendOf(direction),
      });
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
  return { measurements, states, ignored, rejected };
}
