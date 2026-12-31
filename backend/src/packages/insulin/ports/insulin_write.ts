import type {
  InsulinAdministration,
  InsulinAdministrationEntry,
} from "../models/insulin_administration.js";

export interface IdempotencyScope {
  readonly actorId: string;
  readonly ownerId: string;
  readonly operation: "insulin_administration.create";
  readonly key: string;
}

export interface IdempotencyRecord {
  readonly bodyHash: Uint8Array;
  readonly administrationId: string;
  readonly expiresAt: Date;
}

export interface NewAdministration extends InsulinAdministrationEntry {
  readonly ownerId: string;
  readonly actorId: string;
  readonly createdAt: Date;
}

export interface InsulinWork {
  /** Serializes the insulin writes of the owner until the transaction ends. */
  lockOwner(ownerId: string): Promise<void>;
  findKey(scope: IdempotencyScope): Promise<IdempotencyRecord | null>;
  showAdministration(
    ownerId: string,
    id: string,
  ): Promise<InsulinAdministration>;
  findAdministration(
    ownerId: string,
    externalId: string,
  ): Promise<InsulinAdministration | null>;
  createAdministration(
    administration: NewAdministration,
  ): Promise<InsulinAdministration>;
  saveKey(
    scope: IdempotencyScope,
    record: IdempotencyRecord,
    now: Date,
  ): Promise<void>;
}

export type InsulinTransaction = <T>(
  work: (ports: InsulinWork) => Promise<T>,
) => Promise<T>;
