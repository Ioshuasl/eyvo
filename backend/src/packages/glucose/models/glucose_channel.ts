interface Audience {
  subscriptions: number;
  streamId: string | null;
}

/**
 * Which owners are listening in this process and which stream belongs to each.
 * An owner may listen before their stream exists: it is created with the first
 * stored change. Its size follows the number of open subscriptions.
 */
export class GlucoseChannels {
  private readonly audiences = new Map<string, Audience>();
  private readonly owners = new Map<string, string>();

  /** Returns its undo, which may run more than once. */
  join(ownerId: string): () => void {
    const audience = this.audiences.get(ownerId) ?? {
      subscriptions: 0,
      streamId: null,
    };
    audience.subscriptions++;
    this.audiences.set(ownerId, audience);
    let joined = true;
    return () => {
      if (!joined) return;
      joined = false;
      if (--audience.subscriptions > 0) return;
      this.audiences.delete(ownerId);
      if (audience.streamId) this.owners.delete(audience.streamId);
    };
  }

  /** Has no effect on an owner who is no longer listening. */
  associate(ownerId: string, streamId: string): void {
    const audience = this.audiences.get(ownerId);
    if (!audience) return;
    audience.streamId = streamId;
    this.owners.set(streamId, ownerId);
  }

  ownerOf(streamId: string): string | undefined {
    return this.owners.get(streamId);
  }

  isAssociated(ownerId: string): boolean {
    return !!this.audiences.get(ownerId)?.streamId;
  }

  unassociated(): string[] {
    return [...this.audiences]
      .filter(([, { streamId }]) => !streamId)
      .map(([ownerId]) => ownerId);
  }
}
