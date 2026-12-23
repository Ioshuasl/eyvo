import { randomUUID } from "node:crypto";
import type { DatabaseSession } from "../../src/infra/database/database.js";
import { GlucoseReadingIndexRepository } from "../../src/packages/glucose/repositories/glucose_reading_index_repository.js";

/** A synthetic F2 owner with manual readings, written with the F2 tables. */
export async function seedManualHistory(db: DatabaseSession) {
  const owner = await db.user.create({
    data: { emailNormalized: `${randomUUID()}@example.invalid` },
    select: { id: true },
  });
  const source = await db.glucoseSource.create({
    data: { ownerId: owner.id, kind: "manual", sourceKey: "manual" },
    select: { id: true },
  });
  await db.glucoseStream.create({ data: { ownerId: owner.id, revision: 2n } });
  for (const [index, value] of ["99999999.9999", "5.5"].entries()) {
    await db.glucoseReading.create({
      data: {
        ownerId: owner.id,
        sourceId: source.id,
        externalId: randomUUID(),
        measuredAt: new Date(Date.UTC(2026, 11, 22, 10, index)),
        receivedAt: new Date(Date.UTC(2026, 11, 22, 11)),
        value,
        unit: "mmol/L",
        actorId: owner.id,
        revision: BigInt(index + 1),
      },
    });
  }
  const repository = new GlucoseReadingIndexRepository(db);
  const read = async () =>
    (
      await repository.execute(
        { ownerId: owner.id, limit: 10, from: null, to: null },
        10,
        null,
      )
    ).map((reading) => [reading.value, reading.source, reading.trend]);
  return {
    read,
    expected: [
      ["5.5", "manual", null],
      ["99999999.9999", "manual", null],
    ],
  };
}
