import { createHash, randomUUID } from "node:crypto";
import type { Clock } from "../../../shared/types/clock.js";
import { readingCreatedEvent } from "../models/glucose_event.js";
import type { DeviceIdentity } from "../ports/glucose_credential.js";
import type {
  GlucoseIngestTransaction,
  ImportedMeasurement,
  ImportedSensorState,
  StoredContent,
} from "../ports/glucose_ingest.js";

export type GlucoseIngestResult =
  | { status: "revoked" }
  | {
      status: "accepted";
      stored: number;
      duplicate: number;
      conflict: number;
      specialStored: number;
      specialDuplicate: number;
    };

const contentOf = (entry: { value: string; unit: string }) =>
  `${entry.value} ${entry.unit}`;

export class GlucoseReadingIngestService {
  constructor(
    private readonly transaction: GlucoseIngestTransaction,
    private readonly clock: Clock,
  ) {}

  /**
   * Atomic for the whole batch. Identity is (source, externalId): the same
   * content is a duplicate; other content is kept aside and never overwrites.
   */
  execute(
    device: DeviceIdentity,
    measurements: readonly ImportedMeasurement[],
    states: readonly ImportedSensorState[],
    correlationId: string,
  ): Promise<GlucoseIngestResult> {
    const { ownerId, sourceId, credentialId } = device;
    if (measurements.length === 0 && states.length === 0) {
      return Promise.resolve({
        status: "accepted",
        stored: 0,
        duplicate: 0,
        conflict: 0,
        specialStored: 0,
        specialDuplicate: 0,
      });
    }
    return this.transaction(async (work) => {
      const now = this.clock();
      const streamId = await work.lockStream(ownerId, now);
      // Revocation takes the same lock, so none can slip past this check.
      if (!(await work.isCredentialActive(credentialId))) {
        return { status: "revoked" };
      }
      const known = new Map<string, string>(
        (
          await work.matchReadings(sourceId, [
            ...new Set(measurements.map((entry) => entry.externalId)),
          ])
        ).map((stored: StoredContent) => [
          stored.externalId,
          contentOf(stored),
        ]),
      );
      const fresh: ImportedMeasurement[] = [];
      const divergent: ImportedMeasurement[] = [];
      let duplicate = 0;
      for (const entry of measurements) {
        const content = known.get(entry.externalId);
        if (content === undefined) {
          known.set(entry.externalId, contentOf(entry));
          fresh.push(entry);
        } else if (content === contentOf(entry)) {
          duplicate++;
        } else {
          divergent.push(entry);
        }
      }
      if (divergent.length > 0) {
        await work.saveConflicts(
          divergent.map((entry) => ({
            ...entry,
            ownerId,
            sourceId,
            receivedAt: now,
            contentHash: Uint8Array.from(
              createHash("sha256").update(contentOf(entry)).digest(),
            ),
          })),
        );
      }
      if (fresh.length > 0) {
        // Revisions follow measurement time inside the batch.
        fresh.sort((a, b) => a.measuredAt.getTime() - b.measuredAt.getTime());
        const last = await work.advanceStream(ownerId, fresh.length);
        const first = last - BigInt(fresh.length) + 1n;
        const readings = fresh.map((entry, index) => ({
          ...entry,
          id: randomUUID(),
          ownerId,
          sourceId,
          revision: first + BigInt(index),
          receivedAt: now,
        }));
        await work.importReadings(readings);
        await work.createEvents(
          readings.map((reading) =>
            readingCreatedEvent({
              ownerId,
              readingId: reading.id,
              streamId,
              streamVersion: reading.revision,
              correlationId,
              occurredAt: now,
            }),
          ),
          now,
        );
      }
      // Kept apart from readings: no revision, no event, nothing overwritten.
      const specialStored =
        states.length > 0
          ? await work.saveSensorStates(
              states.map((state) => ({
                ...state,
                ownerId,
                sourceId,
                receivedAt: now,
              })),
            )
          : 0;
      return {
        status: "accepted",
        specialStored,
        specialDuplicate: states.length - specialStored,
        stored: fresh.length,
        duplicate,
        conflict: divergent.length,
      };
    });
  }
}
