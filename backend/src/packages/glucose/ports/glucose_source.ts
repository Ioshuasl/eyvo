import type { AuthenticatedSubject } from "../../../shared/types/authenticated_subject.js";

export interface XdripSource {
  readonly id: string;
  readonly createdAt: Date;
  /** Creation instant of the active credential, or null when revoked. */
  readonly credentialCreatedAt: Date | null;
}

export interface SourceActor extends AuthenticatedSubject {
  readonly requestId: string;
}

export type CredentialEvent =
  | "glucose_source.created"
  | "glucose_credential.issued"
  | "glucose_credential.revoked";

/** What an audited operation affected. */
export interface CredentialResource {
  readonly sourceId: string;
  readonly credentialId?: string;
}

export interface GlucoseSourceWork {
  /** Serializes credential changes with the owner's ingestion. */
  lockStream(ownerId: string, now: Date): Promise<string>;
  indexSources(ownerId: string): Promise<XdripSource[]>;
  hasSource(ownerId: string, sourceId: string): Promise<boolean>;
  createSource(ownerId: string, now: Date): Promise<string>;
  createCredential(
    ownerId: string,
    sourceId: string,
    tokenHash: Uint8Array<ArrayBuffer>,
    now: Date,
  ): Promise<string>;
  /** The id of the revoked credential, or null when none was active. */
  revokeCredential(
    ownerId: string,
    sourceId: string,
    now: Date,
  ): Promise<string | null>;
  record(
    event: CredentialEvent,
    actor: SourceActor,
    resource: CredentialResource,
    now: Date,
  ): Promise<void>;
}

export type GlucoseSourceTransaction = <T>(
  work: (ports: GlucoseSourceWork) => Promise<T>,
) => Promise<T>;
