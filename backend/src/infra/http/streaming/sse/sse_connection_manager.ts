import type { ServerResponse } from "node:http";
import type {
  StreamMessage,
  StreamOutcome,
  StreamPublisher,
  StreamSubscription,
} from "../../../../shared/contracts/stream.js";
import { DependencyUnavailable } from "../../../../shared/errors/dependency_unavailable.js";
import type { Clock } from "../../../../shared/types/clock.js";
import { ConcurrencyGate } from "../../../../shared/utils/concurrency_gate.js";
import { within } from "../../../../shared/utils/deadline.js";
import { SseConnection, type SseCloseReason } from "./sse_connection.js";
import { serializeEvent } from "./sse_event_serializer.js";

/** Leaves connections of the database pool to the REST requests. */
const AUTHORIZATION_CONCURRENCY = 2;
const AUTHORIZATION_TIMEOUT_MS = 5000;
const DRAIN_TIMEOUT_MS = 2000;

/** Limits the simultaneous streams of a session across every instance. */
export interface StreamLeases {
  /**
   * Null when the session reached its limit. Rejects when it cannot tell.
   * `onLost` runs when the place can no longer be proven to be held.
   */
  acquire(session: string, onLost: () => void): Promise<(() => void) | null>;
}

export interface SseSettings {
  readonly heartbeatMs: number;
  readonly blockedMs: number;
  readonly maxConnections: number;
  /** Per channel in this process, so that one cannot take every place. */
  readonly maxPerChannel: number;
}

export type SseRefusal =
  | "unavailable"
  | "capacity"
  | "channel_limit"
  | "session_limit"
  | "unauthorized"
  | "abandoned";

type Counts<K extends string> = Partial<Record<K, number>>;

export class SseConnectionManager implements StreamPublisher {
  /** Aggregates only: no identifier of any kind. */
  readonly counters = {
    opened: 0,
    refused: {} as Counts<SseRefusal>,
    closed: {} as Counts<SseCloseReason>,
    forwarded: 0,
    coalesced: 0,
    stale: 0,
    totalDurationMs: 0,
  };
  private readonly connections = new Set<SseConnection>();
  private readonly channels = new Map<string, Set<SseConnection>>();
  private readonly gate = new ConcurrencyGate(AUTHORIZATION_CONCURRENCY);
  private readonly opening = new Set<Promise<StreamOutcome>>();
  private stopping = false;

  constructor(
    private readonly settings: SseSettings,
    private readonly leases: StreamLeases,
    /** Whether notifications are being received right now. */
    private readonly listening: () => boolean,
    private readonly clock: Clock,
    private readonly onClosed: (closed: {
      reason: SseCloseReason;
      durationMs: number;
    }) => void = () => undefined,
  ) {}

  /** Connections held by this process, including the ones being opened. */
  get active(): number {
    return this.connections.size;
  }

  async open(
    res: ServerResponse,
    subscription: StreamSubscription,
  ): Promise<StreamOutcome> {
    const opening = this.admit(res, subscription);
    this.opening.add(opening);
    try {
      return await opening;
    } finally {
      this.opening.delete(opening);
    }
  }

  private async admit(
    res: ServerResponse,
    subscription: StreamSubscription,
  ): Promise<StreamOutcome> {
    if (this.stopping || !this.listening()) return this.refuse("unavailable");
    if (this.connections.size >= this.settings.maxConnections) {
      this.refuse("capacity");
      return "unavailable";
    }
    const members = this.channels.get(subscription.channel)?.size ?? 0;
    if (members >= this.settings.maxPerChannel) {
      this.refuse("channel_limit");
      return "limit_reached";
    }
    const undo: (() => void)[] = [];
    const timing: { openedAt?: number } = {};
    const authorize = () =>
      within(
        this.gate.run(() =>
          // It may have closed while it waited for its turn.
          connection.closed ? Promise.resolve(false) : subscription.authorize(),
        ),
        AUTHORIZATION_TIMEOUT_MS,
      ).catch((cause: unknown) => {
        throw new DependencyUnavailable({ cause });
      });
    const connection: SseConnection = new SseConnection(res, {
      expiresAt: subscription.expiresAt,
      authorize,
      heartbeatMs: this.settings.heartbeatMs,
      blockedMs: this.settings.blockedMs,
      clock: this.clock,
      onClose: (reason) => {
        this.remove(subscription.channel, connection);
        for (const release of undo.splice(0)) release();
        if (timing.openedAt !== undefined) {
          const durationMs = Math.round(performance.now() - timing.openedAt);
          const { closed } = this.counters;
          closed[reason] = (closed[reason] ?? 0) + 1;
          this.counters.totalDurationMs += durationMs;
          this.onClosed({ reason, durationMs });
        }
      },
    });
    /** Keeps what must be undone, at once if the connection already closed. */
    const hold = (release: () => void) => {
      if (connection.closed) release();
      else undo.push(release);
    };
    // From here on, notifications of the channel are kept for this stream.
    this.add(subscription.channel, connection);
    try {
      const release = await this.leases.acquire(subscription.session, () =>
        connection.close("lease_lost"),
      );
      if (!release) {
        connection.close("refused");
        this.refuse("session_limit");
        return "limit_reached";
      }
      hold(release);
      if (!connection.closed) {
        hold(await this.gate.run(() => subscription.prepare()));
      }
      if (!connection.closed && !(await authorize())) {
        connection.close("unauthorized");
      }
    } catch (error) {
      connection.close("refused");
      this.refuse("unavailable");
      throw error;
    }
    switch (connection.closed) {
      case undefined:
        break;
      case "client_closed":
        return this.refuse("abandoned");
      case "expired":
      case "unauthorized":
        return this.refuse("unauthorized");
      default:
        return this.refuse("unavailable");
    }
    timing.openedAt = performance.now();
    this.counters.opened++;
    connection.start(serializeEvent(subscription.greeting()));
    return "opened";
  }

  publish(channel: string, revision: bigint, message: StreamMessage): void {
    const connections = this.channels.get(channel);
    if (!connections) return;
    const frame = serializeEvent(message);
    for (const connection of connections) {
      const outcome = connection.offer(revision, frame);
      if (outcome === "stale") this.counters.stale++;
      else this.counters.forwarded++;
      if (outcome === "coalesced") this.counters.coalesced++;
    }
  }

  interrupt(channel: string): void {
    for (const connection of [...(this.channels.get(channel) ?? [])]) {
      connection.close("events_unavailable");
    }
  }

  closeAll(reason: SseCloseReason): void {
    for (const connection of [...this.connections]) connection.close(reason);
  }

  /** Refuses new streams, ends the open ones and waits for their last query. */
  async stop(): Promise<void> {
    this.stopping = true;
    const connections = [...this.connections];
    this.closeAll("shutdown");
    await within(
      Promise.allSettled([
        ...this.opening,
        ...connections.map((connection) => connection.settled()),
      ]),
      DRAIN_TIMEOUT_MS,
    ).catch(() => undefined);
  }

  private refuse<T extends SseRefusal>(refusal: T): T {
    const { refused } = this.counters;
    refused[refusal] = (refused[refusal] ?? 0) + 1;
    return refusal;
  }

  private add(channel: string, connection: SseConnection): void {
    this.connections.add(connection);
    const members = this.channels.get(channel) ?? new Set();
    this.channels.set(channel, members.add(connection));
  }

  private remove(channel: string, connection: SseConnection): void {
    this.connections.delete(connection);
    const members = this.channels.get(channel);
    members?.delete(connection);
    if (members?.size === 0) this.channels.delete(channel);
  }
}
