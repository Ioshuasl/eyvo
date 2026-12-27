import type { DatabaseSession } from "../../../infra/database/database.js";

export class RefreshTokenConsumeRepository {
  constructor(private readonly db: Pick<DatabaseSession, "refreshToken">) {}

  async execute(id: string, usedAt: Date): Promise<void> {
    const { count } = await this.db.refreshToken.updateMany({
      where: { id, usedAt: null, revokedAt: null, expiresAt: { gt: usedAt } },
      data: { usedAt },
    });
    if (count !== 1)
      throw new Error("Refresh token consumption lost its session lock");
  }
}
