import type { Clock } from "../../../shared/types/clock.js";
import type { CredentialSecrets } from "../ports/glucose_credential.js";
import type {
  GlucoseSourceTransaction,
  SourceActor,
} from "../ports/glucose_source.js";

export const ACTIVE_SOURCE_LIMIT = 5;

export type GlucoseSourceCreateResult =
  | { status: "limit_reached" }
  | { status: "created"; id: string; createdAt: Date; secret: string };

export class GlucoseSourceCreateService {
  constructor(
    private readonly transaction: GlucoseSourceTransaction,
    private readonly secrets: CredentialSecrets,
    private readonly clock: Clock,
  ) {}

  execute(actor: SourceActor): Promise<GlucoseSourceCreateResult> {
    const { secret, tokenHash } = this.secrets.issue();
    return this.transaction(async (work) => {
      const now = this.clock();
      await work.lockStream(actor.userId, now);
      const sources = await work.indexSources(actor.userId);
      if (
        sources.filter((source) => source.credentialCreatedAt).length >=
        ACTIVE_SOURCE_LIMIT
      ) {
        return { status: "limit_reached" };
      }
      const id = await work.createSource(actor.userId, now);
      await work.record("glucose_source.created", actor, { sourceId: id }, now);
      const credentialId = await work.createCredential(
        actor.userId,
        id,
        tokenHash,
        now,
      );
      await work.record(
        "glucose_credential.issued",
        actor,
        { sourceId: id, credentialId },
        now,
      );
      return { status: "created", id, createdAt: now, secret };
    });
  }
}
