import type { UserStatus } from "../../user/user_public.js";

export interface DeviceIdentity {
  readonly ownerId: string;
  readonly sourceId: string;
  readonly credentialId: string;
}

export interface StoredCredential extends DeviceIdentity {
  readonly revokedAt: Date | null;
}

export interface CredentialSecrets {
  /** A new secret for the client and the digest of what the client will send. */
  issue(): { secret: string; tokenHash: Uint8Array<ArrayBuffer> };
  /** Null when the header does not have the protocol's shape. */
  digest(header: string): Uint8Array<ArrayBuffer> | null;
}

export interface CredentialLookup {
  find(tokenHash: Uint8Array<ArrayBuffer>): Promise<StoredCredential | null>;
  ownerStatus(ownerId: string): Promise<UserStatus | null>;
}
