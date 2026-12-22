import { randomBytes } from "node:crypto";
import type { RequestHandler, Router } from "express";
import type { DatabaseSession } from "../../infra/database/database.js";
import type { Clock } from "../../shared/types/clock.js";
import { SignedGlucoseCursor } from "./adapters/signed_glucose_cursor.js";
import { GlucoseController } from "./controllers/glucose_controller.js";
import { glucoseEndpoint } from "./endpoints/glucose_endpoint.js";
import type { GlucoseTransaction, GlucoseWork } from "./ports/glucose_write.js";
import { GlucoseIdempotencyFindRepository } from "./repositories/glucose_idempotency_find_repository.js";
import { GlucoseIdempotencySaveRepository } from "./repositories/glucose_idempotency_save_repository.js";
import { GlucoseReadingCreateRepository } from "./repositories/glucose_reading_create_repository.js";
import { GlucoseReadingFindRepository } from "./repositories/glucose_reading_find_repository.js";
import { GlucoseReadingIndexRepository } from "./repositories/glucose_reading_index_repository.js";
import { GlucoseReadingShowRepository } from "./repositories/glucose_reading_show_repository.js";
import { GlucoseSourceEnsureRepository } from "./repositories/glucose_source_ensure_repository.js";
import { GlucoseStreamAdvanceRepository } from "./repositories/glucose_stream_advance_repository.js";
import { GlucoseStreamLockRepository } from "./repositories/glucose_stream_lock_repository.js";
import { GlucoseCreateService } from "./services/glucose_create_service.js";
import { GlucoseIndexService } from "./services/glucose_index_service.js";

export function createGlucosePorts(db: DatabaseSession): GlucoseWork {
  const lock = new GlucoseStreamLockRepository(db);
  const findKey = new GlucoseIdempotencyFindRepository(db);
  const show = new GlucoseReadingShowRepository(db);
  const source = new GlucoseSourceEnsureRepository(db);
  const find = new GlucoseReadingFindRepository(db);
  const advance = new GlucoseStreamAdvanceRepository(db);
  const create = new GlucoseReadingCreateRepository(db);
  const saveKey = new GlucoseIdempotencySaveRepository(db);
  return {
    lockStream: (ownerId, now) => lock.execute(ownerId, now),
    findKey: (scope) => findKey.execute(scope),
    showReading: (ownerId, id) => show.execute(ownerId, id),
    ensureManualSource: (ownerId, now) => source.execute(ownerId, now),
    findReading: (sourceId, externalId) => find.execute(sourceId, externalId),
    advanceStream: (ownerId) => advance.execute(ownerId),
    createReading: (reading) => create.execute(reading),
    saveKey: (scope, record, now) => saveKey.execute(scope, record, now),
  };
}

export function createGlucoseModule(
  db: DatabaseSession,
  transaction: GlucoseTransaction,
  authenticate: RequestHandler,
  clock: Clock,
): Router {
  const readings = new GlucoseReadingIndexRepository(db);
  const controller = new GlucoseController({
    create: new GlucoseCreateService(transaction, clock),
    index: new GlucoseIndexService(
      (scope, take, after) => readings.execute(scope, take, after),
      new SignedGlucoseCursor(randomBytes(32)),
      clock,
    ),
  });
  return glucoseEndpoint(controller, authenticate);
}
