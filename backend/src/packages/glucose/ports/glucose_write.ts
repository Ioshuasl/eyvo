import type {
  GlucoseMeasurement,
  GlucoseReading,
} from "../models/glucose_reading.js";

export interface IdempotencyScope {
  readonly actorId: string;
  readonly ownerId: string;
  readonly operation: "glucose_reading.create";
  readonly key: string;
}

export interface IdempotencyRecord {
  readonly bodyHash: Uint8Array;
  readonly readingId: string;
  readonly expiresAt: Date;
}

export interface NewReading extends GlucoseMeasurement {
  readonly ownerId: string;
  readonly actorId: string;
  readonly sourceId: string;
  readonly revision: bigint;
  readonly now: Date;
}

export interface GlucoseWork {
  /** Holds the owner's stream row until commit, serializing their writes. */
  lockStream(ownerId: string, now: Date): Promise<void>;
  findKey(scope: IdempotencyScope): Promise<IdempotencyRecord | null>;
  showReading(ownerId: string, id: string): Promise<GlucoseReading>;
  ensureManualSource(ownerId: string, now: Date): Promise<string>;
  findReading(
    sourceId: string,
    externalId: string,
  ): Promise<GlucoseReading | null>;
  advanceStream(ownerId: string): Promise<bigint>;
  createReading(reading: NewReading): Promise<GlucoseReading>;
  saveKey(
    scope: IdempotencyScope,
    record: IdempotencyRecord,
    now: Date,
  ): Promise<void>;
}

export type GlucoseTransaction = <T>(
  work: (ports: GlucoseWork) => Promise<T>,
) => Promise<T>;
