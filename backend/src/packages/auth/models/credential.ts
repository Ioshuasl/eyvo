export interface Credential {
  readonly id: string;
  readonly passwordHash: string;
  readonly changedAt: Date;
}

export function sameCredential(
  original: Credential,
  current: Credential | null,
): boolean {
  return (
    current !== null &&
    current.id === original.id &&
    current.passwordHash === original.passwordHash &&
    current.changedAt.getTime() === original.changedAt.getTime()
  );
}
