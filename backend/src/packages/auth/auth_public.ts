import type { AuthenticatedSubject } from "../../shared/types/authenticated_subject.js";

export interface AccessAuthentication {
  execute(token: string): Promise<AuthenticatedSubject | null>;
}
