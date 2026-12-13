import type { DatabaseSession } from "../../infra/database/database.js";
import type { RecordSecurityEvent } from "./audit_public.js";
import { SecurityEventCreateRepository } from "./repositories/security_event_create_repository.js";

export function createAuditModule(db: DatabaseSession): RecordSecurityEvent {
  const repository = new SecurityEventCreateRepository(db);
  return (event) => repository.execute(event);
}
