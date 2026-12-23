import type { Clock } from "../../../shared/types/clock.js";
import { readingCreatedEvent } from "../models/glucose_event.js";
import {
  measurementDigest,
  presentReading,
  type GlucoseMeasurement,
} from "../models/glucose_reading.js";
import type {
  GlucoseTransaction,
  IdempotencyScope,
} from "../ports/glucose_write.js";

const KEY_RETENTION_MS = 24 * 60 * 60 * 1000;

export type GlucoseCreateResult =
  | { status: "stored"; reading: ReturnType<typeof presentReading> }
  | { status: "key_reused" }
  | { status: "external_id_conflict" };

export class GlucoseCreateService {
  constructor(
    private readonly transaction: GlucoseTransaction,
    private readonly clock: Clock,
  ) {}

  execute(
    ownerId: string,
    key: string,
    measurement: GlucoseMeasurement,
    correlationId: string,
  ): Promise<GlucoseCreateResult> {
    const scope: IdempotencyScope = {
      actorId: ownerId,
      ownerId,
      operation: "glucose_reading.create",
      key,
    };
    const digest = measurementDigest(measurement);
    return this.transaction(async (work) => {
      const now = this.clock();
      const streamId = await work.lockStream(ownerId, now);
      const known = await work.findKey(scope);
      if (known && known.expiresAt > now) {
        if (!digest.equals(known.bodyHash)) return { status: "key_reused" };
        const original = await work.showReading(ownerId, known.readingId);
        return { status: "stored", reading: presentReading(original) };
      }
      const sourceId = await work.ensureManualSource(ownerId, now);
      const existing = await work.findReading(sourceId, measurement.externalId);
      if (existing && !digest.equals(measurementDigest(existing))) {
        return { status: "external_id_conflict" };
      }
      let reading = existing;
      if (!reading) {
        const revision = await work.advanceStream(ownerId, 1);
        reading = await work.createReading({
          ...measurement,
          ownerId,
          actorId: ownerId,
          sourceId,
          revision,
          now,
        });
        const event = readingCreatedEvent({
          ownerId,
          readingId: reading.id,
          streamId,
          streamVersion: revision,
          correlationId,
          occurredAt: now,
        });
        await work.createEvents([event], now);
      }
      await work.saveKey(
        scope,
        {
          bodyHash: digest,
          readingId: reading.id,
          expiresAt: new Date(now.getTime() + KEY_RETENTION_MS),
        },
        now,
      );
      return { status: "stored", reading: presentReading(reading) };
    });
  }
}
