import type { DatabaseSession } from "../../../infra/database/database.js";

export class CredentialCreateRepository {
  constructor(private readonly db: DatabaseSession) {}

  async execute(userId: string, passwordHash: string): Promise<void> {
    await this.db.credential.create({
      data: { userId, passwordHash },
      select: { id: true },
    });
  }
}
