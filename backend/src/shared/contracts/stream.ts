/** Contract between the modules that announce changes and the HTTP streams. */
export interface StreamMessage {
  readonly event: string;
  readonly id?: string;
  readonly data: unknown;
}

export interface StreamSubscription {
  /** Session whose number of simultaneous streams is limited. */
  readonly session: string;
  /** Logical channel, always derived from the authenticated identity. */
  readonly channel: string;
  readonly expiresAt: Date;
  /** Current authorization. Rejects when it cannot be verified. */
  readonly authorize: () => Promise<boolean>;
  /** Runs once messages of the channel are being held. Returns its undo. */
  readonly prepare: () => Promise<() => void>;
  /** First message, built when it is about to be sent. */
  readonly greeting: () => StreamMessage;
}

export type StreamOutcome =
  | "opened"
  /** The client left before the stream was opened. */
  | "abandoned"
  | "unauthorized"
  | "limit_reached"
  | "unavailable";

export type OpenStream = (
  subscription: StreamSubscription,
) => Promise<StreamOutcome>;

export interface StreamPublisher {
  /** Only the greatest pending revision of each stream is kept. */
  publish(channel: string, revision: bigint, message: StreamMessage): void;
  /** Ends the streams of a channel that may have missed a message. */
  interrupt(channel: string): void;
}
