export interface Session {
  readonly id: string;
  readonly userId: string;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  readonly revokedAt: Date | null;
}

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function sessionIsActive(session: Session, now: Date): boolean {
  return session.revokedAt === null && session.expiresAt > now;
}
