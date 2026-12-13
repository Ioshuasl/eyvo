import {
  databaseOperation,
  type DatabaseSession,
} from "../../../infra/database/database.js";
import type { UserStatus } from "../user_public.js";

export class UserFindByEmailRepository {
  constructor(private readonly db: Pick<DatabaseSession, "user">) {}

  execute(
    emailNormalized: string,
  ): Promise<{ id: string; status: UserStatus } | null> {
    return databaseOperation(() =>
      this.db.user.findUnique({
        where: { emailNormalized },
        select: { id: true, status: true },
      }),
    );
  }
}
