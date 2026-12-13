import type { RequestHandler, Router } from "express";
import type { DatabaseSession } from "../../infra/database/database.js";
import { UserController } from "./controllers/user_controller.js";
import { userEndpoint } from "./endpoints/user_endpoint.js";
import { UserCreateRepository } from "./repositories/user_create_repository.js";
import { UserFindByEmailRepository } from "./repositories/user_find_by_email_repository.js";
import { UserFindStatusRepository } from "./repositories/user_find_status_repository.js";
import { UserLockStatusRepository } from "./repositories/user_lock_status_repository.js";
import { UserShowRepository } from "./repositories/user_show_repository.js";
import { UserShowService } from "./services/user_show_service.js";
import {
  normalizeEmail,
  type UserIdentity,
  type UserRegistration,
  type UserStatus,
} from "./user_public.js";

export function createUserIdentity(db: DatabaseSession): UserIdentity {
  const email = new UserFindByEmailRepository(db);
  const status = new UserFindStatusRepository(db);
  return {
    findByEmail: (value) => email.execute(normalizeEmail(value)),
    status: (id) => status.execute(id),
  };
}

export function createUserRegistration(db: DatabaseSession): UserRegistration {
  const repository = new UserCreateRepository(db);
  return { createUser: (email) => repository.execute(normalizeEmail(email)) };
}

export function createUserStatusLock(
  db: DatabaseSession,
): (id: string) => Promise<UserStatus | null> {
  const repository = new UserLockStatusRepository(db);
  return (id) => repository.execute(id);
}

export function createUserModule(
  db: DatabaseSession,
  authenticate: RequestHandler,
): Router {
  const repository = new UserShowRepository(db);
  return userEndpoint(
    new UserController(new UserShowService((id) => repository.execute(id))),
    authenticate,
  );
}
