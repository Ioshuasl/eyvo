import type { StreamPublisher } from "../../../shared/contracts/stream.js";
import type { GlucoseChannels } from "../models/glucose_channel.js";
import type { ChangeNotification } from "../ports/glucose_delivery.js";
import type { FindStreams } from "../ports/glucose_subscription.js";

const UNLISTENED_MAX = 10_000;

/** Routes a change to the streams of the owner of the changed data. */
export class GlucoseChangeForwardService {
  /** Changes of streams whose owner is not known yet; greatest revision. */
  private waiting = new Map<string, ChangeNotification>();
  private resolving: Promise<void> | undefined;
  /**
   * Streams found to have no listener. They already exist, so whoever starts
   * listening later finds them when subscribing: it is safe to ignore them.
   */
  private readonly unlistened = new Set<string>();

  constructor(
    private readonly channels: GlucoseChannels,
    private readonly findStreams: FindStreams,
    private readonly publisher: StreamPublisher,
    private readonly onError: (error: unknown) => void,
  ) {}

  /** Resolves when the notification was routed or discarded. */
  async execute(notification: ChangeNotification): Promise<void> {
    const { streamId } = notification;
    if (this.forward(notification) || this.unlistened.has(streamId)) return;
    const known = this.waiting.get(streamId);
    if (!known || BigInt(known.revision) < BigInt(notification.revision)) {
      this.waiting.set(streamId, notification);
    }
    // One query at a time, whatever the number of notifications.
    this.resolving ??= Promise.resolve().then(() => this.resolve());
    await this.resolving;
  }

  private forward({
    streamId,
    revision,
    occurredAt,
  }: ChangeNotification): boolean {
    const ownerId = this.channels.ownerOf(streamId);
    if (!ownerId) return false;
    this.publisher.publish(ownerId, BigInt(revision), {
      event: "glucose.changed",
      id: revision,
      data: { version: 1, timestamp: occurredAt, payload: { revision } },
    });
    return true;
  }

  private async resolve(): Promise<void> {
    // Cleared in the same step in which nothing is waiting any more.
    try {
      while (this.waiting.size > 0) await this.route();
    } finally {
      this.resolving = undefined;
    }
  }

  private async route(): Promise<void> {
    const batch = this.waiting;
    this.waiting = new Map();
    const ownerIds = this.channels.unassociated();
    let failure: { readonly error: unknown } | undefined;
    if (ownerIds.length > 0) {
      try {
        for (const { id, ownerId } of await this.findStreams(ownerIds)) {
          this.channels.associate(ownerId, id);
        }
      } catch (error) {
        failure = { error };
      }
    }
    for (const [streamId, notification] of batch) {
      if (this.forward(notification) || failure) continue;
      if (this.unlistened.size >= UNLISTENED_MAX) this.unlistened.clear();
      this.unlistened.add(streamId);
    }
    if (failure) {
      // Any of them may have missed their first change: they start over.
      for (const ownerId of ownerIds) this.publisher.interrupt(ownerId);
      this.onError(failure.error);
    }
  }
}
