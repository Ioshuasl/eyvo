import type { DatabaseSession } from "../../../infra/database/database.js";

export class RefreshTokenCreateRepository {
  constructor(private readonly db: Pick<DatabaseSession, "refreshToken">) {}

  async execute(
    sessionId: string,
    tokenHash: Uint8Array<ArrayBuffer>,
    createdAt: Date,
    expiresAt: Date,
  ): Promise<void> {
    await this.db.refreshToken.create({
      data: { sessionId, tokenHash, createdAt, expiresAt },
      select: { id: true },
    });
  }
}
