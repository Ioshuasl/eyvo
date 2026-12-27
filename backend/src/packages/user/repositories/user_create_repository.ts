import type { DatabaseSession } from "../../../infra/database/database.js";
import { EmailAlreadyRegistered } from "../user_public.js";

export class UserCreateRepository {
  constructor(private readonly db: DatabaseSession) {}

  async execute(emailNormalized: string): Promise<string> {
    const users = await this.db.$queryRaw<{ id: string }[]>`
      INSERT INTO users (email_normalized)
      VALUES (${emailNormalized})
      ON CONFLICT (email_normalized) DO NOTHING
      RETURNING id
    `;
    const user = users[0];
    if (!user) throw new EmailAlreadyRegistered();
    return user.id;
  }
}
