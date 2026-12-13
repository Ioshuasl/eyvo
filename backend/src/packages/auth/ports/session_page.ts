export interface SessionPosition {
  readonly id: string;
  readonly createdAt: Date;
}

export type ListedSession = SessionPosition & { readonly expiresAt: Date };

export interface SessionCursor {
  decode(
    cursor: string,
    userId: string,
    limit: number,
    now: Date,
  ): SessionPosition | null;
  encode(
    position: SessionPosition,
    userId: string,
    limit: number,
    now: Date,
  ): string;
}
