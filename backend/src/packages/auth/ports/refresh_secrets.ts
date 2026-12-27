export interface RefreshSecrets {
  issue(): { value: string; digest: Uint8Array<ArrayBuffer> };
  digest(value: string): Uint8Array<ArrayBuffer> | null;
}

export type CreateRefresh = (
  sessionId: string,
  digest: Uint8Array<ArrayBuffer>,
  createdAt: Date,
  expiresAt: Date,
) => Promise<void>;
