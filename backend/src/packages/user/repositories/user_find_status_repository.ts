import {
  databaseOperation,
  type DatabaseSession,
} from "../../../infra/database/database.js";
import type { UserStatus } from "../user_public.js";

export class UserFindStatusRepository {
  constructor(private readonly db: Pick<DatabaseSession, "user">) {}

  async execute(id: string): Promise<UserStatus | null> {
    const user = await databaseOperation(() =>
      this.db.user.findUnique({ where: { id }, select: { status: true } }),
    );
    return user?.status ?? null;
  }
}
