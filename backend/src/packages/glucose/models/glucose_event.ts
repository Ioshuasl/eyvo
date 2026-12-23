import { randomUUID } from "node:crypto";

/** Versioned integration event. Carries references only, never clinical values. */
export const READING_CREATED = "glucose.reading.created";
export const READING_CREATED_VERSION = 1;
/** The single consumer of F3: announces that an owner's stream changed. */
export const CHANGE_NOTIFIER = "glucose.changed_notifier";
export const DELIVERY_MAX_ATTEMPTS = 5;

export interface GlucoseEvent {
  readonly id: string;
  readonly type: string;
  readonly schemaVersion: number;
  readonly ownerId: string;
  readonly readingId: string;
  readonly streamId: string;
  readonly streamVersion: bigint;
  readonly correlationId: string;
  readonly occurredAt: Date;
}

export function readingCreatedEvent(
  input: Omit<GlucoseEvent, "id" | "type" | "schemaVersion">,
): GlucoseEvent {
  return {
    ...input,
    id: randomUUID(),
    type: READING_CREATED,
    schemaVersion: READING_CREATED_VERSION,
  };
}
