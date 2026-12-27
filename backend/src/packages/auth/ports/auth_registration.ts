import type { UserRegistration } from "../../user/user_public.js";

export interface RegistrationWork extends UserRegistration {
  createCredential(userId: string, passwordHash: string): Promise<void>;
}

export type AuthRegistration = (
  work: (ports: RegistrationWork) => Promise<void>,
) => Promise<void>;
