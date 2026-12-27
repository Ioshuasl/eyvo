import type { Clock } from "../../../shared/types/clock.js";
import type {
  GlucoseSourceTransaction,
  SourceActor,
} from "../ports/glucose_source.js";

export class GlucoseCredentialDeleteService {
  constructor(
    private readonly transaction: GlucoseSourceTransaction,
    private readonly clock: Clock,
  ) {}

  /** Idempotent. False when the owner has no such source. */
  execute(actor: SourceActor, sourceId: string): Promise<boolean> {
    return this.transaction(async (work) => {
      const now = this.clock();
      await work.lockStream(actor.userId, now);
      if (!(await work.hasSource(actor.userId, sourceId))) return false;
      const revoked = await work.revokeCredential(actor.userId, sourceId, now);
      if (revoked) {
        await work.record(
          "glucose_credential.revoked",
          actor,
          { sourceId, credentialId: revoked },
          now,
        );
      }
      return true;
    });
  }
}
