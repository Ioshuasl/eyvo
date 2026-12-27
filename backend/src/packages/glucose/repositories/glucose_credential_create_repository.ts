import type { DatabaseSession } from "../../../infra/database/database.js";

export class GlucoseCredentialCreateRepository {
  constructor(
    private readonly db: Pick<DatabaseSession, "glucoseSourceCredential">,
  ) {}

  async execute(
    ownerId: string,
    sourceId: string,
    tokenHash: Uint8Array<ArrayBuffer>,
    now: Date,
  ): Promise<string> {
    const { id } = await this.db.glucoseSourceCredential.create({
      data: { ownerId, sourceId, tokenHash, createdAt: now },
      select: { id: true },
    });
    return id;
  }
}
