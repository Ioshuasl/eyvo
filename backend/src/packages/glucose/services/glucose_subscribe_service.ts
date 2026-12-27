import type {
  OpenStream,
  StreamOutcome,
} from "../../../shared/contracts/stream.js";
import type { Clock } from "../../../shared/types/clock.js";
import type {
  AccessGrant,
  AccessVerification,
} from "../../auth/auth_public.js";
import type { GlucoseChannels } from "../models/glucose_channel.js";
import type { FindStreams } from "../ports/glucose_subscription.js";

/** Announces to an owner that their glucose data changed, without the data. */
export class GlucoseSubscribeService {
  constructor(
    private readonly access: AccessVerification,
    private readonly channels: GlucoseChannels,
    private readonly findStreams: FindStreams,
    private readonly clock: Clock,
  ) {}

  /** Owner and session come only from the verified access grant. */
  execute(grant: AccessGrant, open: OpenStream): Promise<StreamOutcome> {
    const { userId, sessionId } = grant.subject;
    return open({
      session: sessionId,
      channel: userId,
      expiresAt: grant.expiresAt,
      authorize: () => this.access.execute(grant),
      prepare: () => this.prepare(userId),
      greeting: () => ({
        event: "ready",
        data: {
          version: 1,
          timestamp: this.clock().toISOString(),
          payload: {},
        },
      }),
    });
  }

  private async prepare(ownerId: string): Promise<() => void> {
    // Joining first: a stream created after the query below is announced by
    // its first notification, which looks for the owners still without one.
    const leave = this.channels.join(ownerId);
    try {
      if (!this.channels.isAssociated(ownerId)) {
        for (const { id } of await this.findStreams([ownerId])) {
          this.channels.associate(ownerId, id);
        }
      }
      return leave;
    } catch (error) {
      leave();
      throw error;
    }
  }
}
