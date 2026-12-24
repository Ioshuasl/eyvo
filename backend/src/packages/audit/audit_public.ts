export type SecurityEventType =
  | "session.created"
  | "session.logout"
  | "session.revoked"
  | "refresh.reused"
  | "glucose_source.created"
  | "glucose_credential.issued"
  | "glucose_credential.revoked";

export interface SecurityEvent {
  readonly eventType: SecurityEventType;
  readonly actorId: string;
  readonly sessionId: string;
  readonly requestId: string;
  readonly createdAt: Date;
  /** Opaque row ids, never authentication material. */
  readonly resourceId?: string;
  readonly credentialId?: string;
}

export type RecordSecurityEvent = (event: SecurityEvent) => Promise<void>;
