export type UserStatus = "active" | "disabled";

export class EmailAlreadyRegistered extends Error {
  constructor(options?: ErrorOptions) {
    super("Email already registered", options);
  }
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export interface UserRegistration {
  createUser(email: string): Promise<string>;
}

export interface UserIdentity {
  findByEmail(
    email: string,
  ): Promise<{ id: string; status: UserStatus } | null>;
  status(userId: string): Promise<UserStatus | null>;
}
