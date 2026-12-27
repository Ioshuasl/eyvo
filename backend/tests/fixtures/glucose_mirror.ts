/**
 * Reference client of the reconciliation described in Eyvo-F4.md. It keeps a
 * snapshot converging to the server even when notifications are lost.
 */
export interface Snapshot {
  readonly revision: bigint;
  readonly data: unknown;
}

export interface MirrorPorts {
  /** Rejects with AccessDenied when the token is refused. */
  readonly read: () => Promise<Snapshot>;
  /** Opens a stream and resolves when it ends. */
  readonly listen: (handlers: {
    ready: () => void;
    changed: (revision: bigint) => void;
  }) => Promise<void>;
  /** False when the session can no longer be renewed. */
  readonly renew: () => Promise<boolean>;
  readonly wait: (ms: number) => Promise<void>;
  readonly random: () => number;
}

export class AccessDenied extends Error {}

const MAX_BEHIND = 3;

export function reconnectDelay(attempt: number, random: number): number {
  const ceiling = Math.min(30_000, 1000 * 2 ** attempt);
  return Math.max(1000, Math.round(ceiling * (0.5 + random / 2)));
}

export class GlucoseMirror {
  current: Snapshot | null = null;
  outdated = true;
  stopped = false;
  private wanted = 0n;
  private due = false;
  private reading: Promise<void> | undefined;

  constructor(private readonly ports: MirrorPorts) {}

  changed(revision: bigint): void {
    if (revision > this.wanted) this.wanted = revision;
    if (this.wanted > (this.current?.revision ?? -1n)) void this.sync();
  }

  /** On opening, on every reconnection and periodically. One read at a time. */
  sync(): Promise<void> {
    this.due = true;
    return (this.reading ??= this.pump().finally(() => {
      this.reading = undefined;
    }));
  }

  async run(): Promise<void> {
    let attempt = 0;
    while (!this.stopped) {
      try {
        await this.ports.listen({
          ready: () => {
            attempt = 0;
            void this.sync();
          },
          changed: (revision) => this.changed(revision),
        });
      } catch (error) {
        if (error instanceof AccessDenied && !(await this.ports.renew())) {
          this.stopped = true;
          break;
        }
      }
      this.outdated = true;
      if (this.stopped) break;
      await this.ports.wait(reconnectDelay(attempt++, this.ports.random()));
    }
  }

  private async pump(): Promise<void> {
    let behind = 0;
    try {
      while (this.due) {
        this.due = false;
        const snapshot = await this.ports.read();
        // A slow answer never replaces a newer one.
        if (!this.current || snapshot.revision >= this.current.revision) {
          this.current = snapshot;
        }
        if (this.current.revision < this.wanted) {
          if (++behind >= MAX_BEHIND) throw new Error("Snapshot is behind");
          this.due = true;
        }
      }
      this.outdated = false;
    } catch {
      this.due = false;
      this.outdated = true;
    }
  }
}
