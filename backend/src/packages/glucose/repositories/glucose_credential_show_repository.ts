import type { DatabaseSession } from "../../../infra/database/database.js";

export class GlucoseCredentialShowRepository {
  constructor(
    private readonly db: Pick<DatabaseSession, "glucoseSourceCredential">,
  ) {}

  async execute(credentialId: string): Promise<boolean> {
    const active = await this.db.glucoseSourceCredential.findFirst({
      where: { id: credentialId, revokedAt: null },
      select: { id: true },
    });
    return active !== null;
  }
}
