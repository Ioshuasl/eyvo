import {
  databaseOperation,
  type DatabaseSession,
} from "../../../infra/database/database.js";
import type { StoredCredential } from "../ports/glucose_credential.js";

export class GlucoseCredentialFindRepository {
  constructor(
    private readonly db: Pick<DatabaseSession, "glucoseSourceCredential">,
  ) {}

  async execute(
    tokenHash: Uint8Array<ArrayBuffer>,
  ): Promise<StoredCredential | null> {
    const row = await databaseOperation(() =>
      this.db.glucoseSourceCredential.findUnique({
        where: { tokenHash },
        select: { id: true, ownerId: true, sourceId: true, revokedAt: true },
      }),
    );
    if (!row) return null;
    const { id, ...credential } = row;
    return { ...credential, credentialId: id };
  }
}
