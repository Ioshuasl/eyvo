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

export interface DeliveryStore {
  /** Counts an attempt. Null when the delivery already has a final state. */
  begin(
    id: string,
    now: Date,
    reconcileAt: Date,
  ): Promise<StartedDelivery | null>;
  complete(id: string, now: Date): Promise<void>;
  retry(id: string, retryAt: Date, errorCode: string): Promise<void>;
  fail(id: string, now: Date, errorCode: string): Promise<void>;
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
