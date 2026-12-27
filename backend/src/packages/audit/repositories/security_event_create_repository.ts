import type { DatabaseSession } from "../../../infra/database/database.js";
import type { SecurityEvent } from "../audit_public.js";

export class SecurityEventCreateRepository {
  constructor(private readonly db: Pick<DatabaseSession, "securityEvent">) {}

  async execute(event: SecurityEvent): Promise<void> {
    await this.db.securityEvent.create({ data: event, select: { id: true } });
  }
}
