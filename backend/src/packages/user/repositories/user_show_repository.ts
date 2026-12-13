import {
  databaseOperation,
  type DatabaseSession,
} from "../../../infra/database/database.js";
import type { UserProfileRecord } from "../services/user_show_service.js";

export class UserShowRepository {
  constructor(private readonly db: Pick<DatabaseSession, "user">) {}

  execute(id: string): Promise<UserProfileRecord | null> {
    return databaseOperation(() =>
      this.db.user.findFirst({
        where: { id, status: "active" },
        select: {
          id: true,
          emailNormalized: true,
          status: true,
          createdAt: true,
        },
      }),
    );
  }
}
