import {
  databaseOperation,
  type DatabaseSession,
} from "../../../infra/database/database.js";
import type { RefreshToken } from "../models/refresh_token.js";

export class RefreshTokenFindRepository {
  constructor(private readonly db: Pick<DatabaseSession, "refreshToken">) {}

  execute(tokenHash: Uint8Array<ArrayBuffer>): Promise<RefreshToken | null> {
    return databaseOperation(() =>
      this.db.refreshToken.findUnique({
        where: { tokenHash },
        select: {
          id: true,
          sessionId: true,
          createdAt: true,
          expiresAt: true,
          usedAt: true,
          revokedAt: true,
        },
      }),
    );
  }
}
