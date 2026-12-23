export type SecurityEventType =
  | "session.created"
  | "session.logout"
  | "session.revoked"
  | "refresh.reused"
  | "glucose_credential.issued"
  | "glucose_credential.revoked";

export interface SecurityEvent {
  readonly eventType: SecurityEventType;
  readonly actorId: string;
  readonly sessionId: string;
  readonly requestId: string;
  readonly createdAt: Date;
}

export type RecordSecurityEvent = (event: SecurityEvent) => Promise<void>;
