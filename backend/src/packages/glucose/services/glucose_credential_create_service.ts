import type { Clock } from "../../../shared/types/clock.js";
import type { CredentialSecrets } from "../ports/glucose_credential.js";
import type {
  GlucoseSourceTransaction,
  SourceActor,
} from "../ports/glucose_source.js";
import { ACTIVE_SOURCE_LIMIT } from "./glucose_source_create_service.js";

export type GlucoseCredentialCreateResult =
  | { status: "not_found" }
  | { status: "limit_reached" }
  | { status: "created"; secret: string };

/** Rotation. The source, and so the deduplication history, stays the same. */
export class GlucoseCredentialCreateService {
  constructor(
    private readonly transaction: GlucoseSourceTransaction,
    private readonly secrets: CredentialSecrets,
    private readonly clock: Clock,
  ) {}

  execute(
    actor: SourceActor,
    sourceId: string,
  ): Promise<GlucoseCredentialCreateResult> {
    const { secret, tokenHash } = this.secrets.issue();
    return this.transaction(async (work) => {
      const now = this.clock();
      await work.lockStream(actor.userId, now);
      if (!(await work.hasSource(actor.userId, sourceId))) {
        return { status: "not_found" };
      }
      // The list always carries every active source.
      const active = (await work.indexSources(actor.userId)).filter(
        (source) => source.credentialCreatedAt,
      );
      if (
        !active.some((source) => source.id === sourceId) &&
        active.length >= ACTIVE_SOURCE_LIMIT
      ) {
        return { status: "limit_reached" };
      }
      const revoked = await work.revokeCredential(actor.userId, sourceId, now);
      if (revoked) {
        await work.record(
          "glucose_credential.revoked",
          actor,
          { sourceId, credentialId: revoked },
          now,
        );
      }
      const credentialId = await work.createCredential(
        actor.userId,
        sourceId,
        tokenHash,
        now,
      );
      await work.record(
        "glucose_credential.issued",
        actor,
        { sourceId, credentialId },
        now,
      );
      return { status: "created", secret };
    });
  }
}
