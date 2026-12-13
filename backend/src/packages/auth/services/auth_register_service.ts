import { EmailAlreadyRegistered } from "../../user/user_public.js";
import type { AuthRegistration } from "../ports/auth_registration.js";
import type { PasswordHasher } from "../ports/password_hasher.js";

export class AuthRegisterService {
  constructor(
    private readonly transaction: AuthRegistration,
    private readonly passwords: PasswordHasher,
  ) {}

  async execute(email: string, password: string): Promise<void> {
    const hash = await this.passwords.hash(password);
    try {
      await this.transaction(async (ports) => {
        const userId = await ports.createUser(email);
        await ports.createCredential(userId, hash);
      });
    } catch (error) {
      if (!(error instanceof EmailAlreadyRegistered)) throw error;
    }
  }
}
