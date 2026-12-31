import { randomBytes } from "node:crypto";
import type { RequestHandler, Router } from "express";
import type { DatabaseSession } from "../../infra/database/database.js";
import type { Clock } from "../../shared/types/clock.js";
import { SignedInsulinCursor } from "./adapters/signed_insulin_cursor.js";
import { InsulinController } from "./controllers/insulin_controller.js";
import { insulinEndpoint } from "./endpoints/insulin_endpoint.js";
import type { InsulinTransaction, InsulinWork } from "./ports/insulin_write.js";
import { InsulinAdministrationCreateRepository } from "./repositories/insulin_administration_create_repository.js";
import { InsulinAdministrationFindRepository } from "./repositories/insulin_administration_find_repository.js";
import { InsulinAdministrationIndexRepository } from "./repositories/insulin_administration_index_repository.js";
import { InsulinAdministrationShowRepository } from "./repositories/insulin_administration_show_repository.js";
import { InsulinIdempotencyFindRepository } from "./repositories/insulin_idempotency_find_repository.js";
import { InsulinIdempotencySaveRepository } from "./repositories/insulin_idempotency_save_repository.js";
import { InsulinOwnerLockRepository } from "./repositories/insulin_owner_lock_repository.js";
import { InsulinCreateService } from "./services/insulin_create_service.js";
import { InsulinIndexService } from "./services/insulin_index_service.js";

export function createInsulinPorts(db: DatabaseSession): InsulinWork {
  const lock = new InsulinOwnerLockRepository(db);
  const findKey = new InsulinIdempotencyFindRepository(db);
  const show = new InsulinAdministrationShowRepository(db);
  const find = new InsulinAdministrationFindRepository(db);
  const create = new InsulinAdministrationCreateRepository(db);
  const saveKey = new InsulinIdempotencySaveRepository(db);
  return {
    lockOwner: (ownerId) => lock.execute(ownerId),
    findKey: (scope) => findKey.execute(scope),
    showAdministration: (ownerId, id) => show.execute(ownerId, id),
    findAdministration: (ownerId, externalId) =>
      find.execute(ownerId, externalId),
    createAdministration: (administration) => create.execute(administration),
    saveKey: (scope, record, now) => saveKey.execute(scope, record, now),
  };
}

export interface InsulinModuleOptions {
  readonly transaction: InsulinTransaction;
  readonly authenticate: RequestHandler;
  readonly clock: Clock;
}

export function createInsulinModule(
  db: DatabaseSession,
  { transaction, authenticate, clock }: InsulinModuleOptions,
): Router {
  const administrations = new InsulinAdministrationIndexRepository(db);
  const controller = new InsulinController({
    create: new InsulinCreateService(transaction, clock),
    index: new InsulinIndexService(
      (scope, take, after) => administrations.execute(scope, take, after),
      new SignedInsulinCursor(randomBytes(32)),
      clock,
    ),
  });
  return insulinEndpoint(controller, authenticate);
}
