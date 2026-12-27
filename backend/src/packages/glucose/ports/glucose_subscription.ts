export interface StreamState {
  readonly id: string;
  readonly ownerId: string;
}

/** Streams of these owners, read from the source of truth. */
export type FindStreams = (
  ownerIds: readonly string[],
) => Promise<StreamState[]>;
