import type {
  CredentialLookup,
  CredentialSecrets,
  DeviceIdentity,
} from "../ports/glucose_credential.js";

export class GlucoseCredentialAuthenticateService {
  constructor(
    private readonly lookup: CredentialLookup,
    private readonly secrets: CredentialSecrets,
  ) {}

  /** Null for any failure, so that callers cannot tell the causes apart. */
  async execute(header: string): Promise<DeviceIdentity | null> {
    const hash = this.secrets.digest(header);
    if (!hash) return null;
    const credential = await this.lookup.find(hash);
    if (!credential || credential.revokedAt) return null;
    const status = await this.lookup.ownerStatus(credential.ownerId);
    if (status !== "active") return null;
    const { ownerId, sourceId, credentialId } = credential;
    return { ownerId, sourceId, credentialId };
  }
}
