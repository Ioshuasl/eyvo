export interface ClaimedDelivery {
  readonly id: string;
  readonly publishFailures: number;
}

export interface StartedDelivery {
  readonly id: string;
  readonly attempts: number;
  readonly consumer: string;
  readonly eventId: string;
  readonly type: string;
  readonly schemaVersion: number;
  readonly streamId: string;
  readonly streamVersion: bigint;
  readonly occurredAt: Date;
  readonly correlationId: string;
}

export interface OutboxStats {
  readonly pending: number;
  readonly published: number;
  readonly failed: number;
  /** Age of the oldest delivery without a receipt, in milliseconds. */
  readonly oldestPendingMs: number;
}

export interface OutboxClaim {
  claim(
    now: Date,
    take: number,
    leaseToken: string,
    leaseUntil: Date,
  ): Promise<ClaimedDelivery[]>;
  markPublished(
    ids: readonly string[],
    leaseToken: string,
    now: Date,
    reconcileAt: Date,
  ): Promise<void>;
  release(
    ids: readonly string[],
    leaseToken: string,
    retryAt: Date,
  ): Promise<void>;
}

export interface DeliveryQueue {
  /** Enqueues one job per delivery, using the delivery id as job id. */
  publish(ids: readonly string[]): Promise<void>;
}

/** Ownership of one processing attempt, checked by every later transition. */
export interface AttemptAdmission {
  readonly token: string;
  readonly now: Date;
  readonly expiresAt: Date;
  readonly reconcileAt: Date;
  readonly maxAttempts: number;
}

export interface DeliveryStore {
  /**
   * Admits and counts one attempt. Null when the delivery is final, owned by a
   * live attempt, waiting for its backoff or out of attempts.
   */
  begin(
    id: string,
    admission: AttemptAdmission,
  ): Promise<StartedDelivery | null>;
  /** Fails an abandoned delivery that has no attempts left. */
  exhaust(id: string, now: Date, maxAttempts: number): Promise<boolean>;
  /** The three transitions below return false when ownership was lost. */
  complete(id: string, token: string, now: Date): Promise<boolean>;
  retry(
    id: string,
    token: string,
    retryAt: Date,
    errorCode: string,
  ): Promise<boolean>;
  fail(
    id: string,
    token: string,
    now: Date,
    errorCode: string,
  ): Promise<boolean>;
}

export interface ChangeNotification {
  readonly version: 1;
  readonly eventId: string;
  readonly streamId: string;
  readonly revision: string;
  readonly occurredAt: string;
}

export interface ChangeNotifier {
  notify(notification: ChangeNotification): Promise<void>;
}
