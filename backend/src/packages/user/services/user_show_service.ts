import type { UserStatus } from "../user_public.js";

export interface UserProfileRecord {
  readonly id: string;
  readonly emailNormalized: string;
  readonly status: UserStatus;
  readonly createdAt: Date;
}

export class UserShowService {
  constructor(
    private readonly show: (id: string) => Promise<UserProfileRecord | null>,
  ) {}

  async execute(userId: string) {
    const user = await this.show(userId);
    if (!user) return null;
    return {
      id: user.id,
      email: user.emailNormalized,
      status: user.status,
      createdAt: user.createdAt.toISOString(),
    };
  }
}
