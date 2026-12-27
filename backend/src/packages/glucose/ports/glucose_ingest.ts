import type { GlucoseEvent } from "../models/glucose_event.js";
import type { GlucoseUnit } from "../models/glucose_reading.js";

/** Source-independent input of automated ingestion. */
export interface ImportedMeasurement {
  readonly externalId: string;
  readonly measuredAt: Date;
  readonly value: string;
  readonly unit: GlucoseUnit;
  readonly trend: string | null;
}

/** A code that is not a glucose value, kept as received. */
export interface ImportedSensorState {
  readonly externalId: string;
  readonly measuredAt: Date;
  readonly code: number;
  /** "ambiguous": documented with more than one meaning. */
  readonly classification: "ambiguous" | "undetermined";
  readonly device: string | null;
  readonly trend: string | null;
}

export interface ReceivedSensorState extends ImportedSensorState {
  readonly ownerId: string;
  readonly sourceId: string;
  readonly receivedAt: Date;
}

export interface ImportedReading extends ImportedMeasurement {
  readonly id: string;
  readonly ownerId: string;
  readonly sourceId: string;
  readonly revision: bigint;
  readonly receivedAt: Date;
}

export interface ConflictingMeasurement extends ImportedMeasurement {
  readonly ownerId: string;
  readonly sourceId: string;
  readonly contentHash: Uint8Array<ArrayBuffer>;
  readonly receivedAt: Date;
}

export interface StoredContent {
  readonly externalId: string;
  readonly value: string;
  readonly unit: string;
}

export interface GlucoseIngestWork {
  lockStream(ownerId: string, now: Date): Promise<string>;
  isCredentialActive(credentialId: string): Promise<boolean>;
  matchReadings(
    sourceId: string,
    externalIds: readonly string[],
  ): Promise<StoredContent[]>;
  advanceStream(ownerId: string, count: number): Promise<bigint>;
  importReadings(readings: readonly ImportedReading[]): Promise<void>;
  saveConflicts(conflicts: readonly ConflictingMeasurement[]): Promise<void>;
  saveSensorStates(states: readonly ReceivedSensorState[]): Promise<number>;
  createEvents(events: readonly GlucoseEvent[], now: Date): Promise<void>;
}

export type GlucoseIngestTransaction = <T>(
  work: (ports: GlucoseIngestWork) => Promise<T>,
) => Promise<T>;
