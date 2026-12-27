import type { DatabaseSession } from "../../../infra/database/database.js";
import type { Credential } from "../models/credential.js";

export class CredentialLockRepository {
  constructor(private readonly db: Pick<DatabaseSession, "$queryRaw">) {}

  async execute(userId: string): Promise<Credential | null> {
    const [credential] = await this.db.$queryRaw<Credential[]>`
      SELECT id, password_hash AS "passwordHash", changed_at AS "changedAt"
      FROM credentials WHERE user_id = ${userId}::uuid FOR SHARE
    `;
    return credential ?? null;
  }
}
