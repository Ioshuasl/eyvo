import type { DatabaseSession } from "../../../infra/database/database.js";
import type { UserStatus } from "../user_public.js";

export class UserLockStatusRepository {
  constructor(private readonly db: Pick<DatabaseSession, "$queryRaw">) {}

  async execute(userId: string): Promise<UserStatus | null> {
    const [user] = await this.db.$queryRaw<{ status: UserStatus }[]>`
      SELECT status::text AS status FROM users WHERE id = ${userId}::uuid FOR SHARE
    `;
    return user?.status ?? null;
  }
}
