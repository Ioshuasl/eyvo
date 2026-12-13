import {
  databaseOperation,
  type DatabaseSession,
} from "../../../infra/database/database.js";
import type { Credential } from "../models/credential.js";

export class CredentialFindRepository {
  constructor(private readonly db: Pick<DatabaseSession, "credential">) {}

  execute(userId: string): Promise<Credential | null> {
    return databaseOperation(() =>
      this.db.credential.findUnique({
        where: { userId },
        select: { id: true, passwordHash: true, changedAt: true },
      }),
    );
  }
}
