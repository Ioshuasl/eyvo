import type { Clock } from "../../../shared/types/clock.js";
import type {
  AccessAuthentication,
  AccessGrant,
  AccessVerification,
} from "../auth_public.js";
import type { AccessTokens } from "../ports/access_tokens.js";

export class AccessAuthenticateService implements AccessAuthentication {
  constructor(
    private readonly tokens: AccessTokens,
    private readonly access: AccessVerification,
    private readonly clock: Clock,
  ) {}

  async execute(token: string): Promise<AccessGrant | null> {
    const grant = await this.tokens.verify(token, this.clock());
    return grant && (await this.access.execute(grant)) ? grant : null;
  }
}
