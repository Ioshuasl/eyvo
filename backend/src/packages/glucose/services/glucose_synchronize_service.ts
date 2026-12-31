import type { Clock } from "../../../shared/types/clock.js";
import { presentReading } from "../models/glucose_reading.js";
import type {
  GlucoseSyncSnapshot,
  SyncCursor,
  SyncPosition,
  SyncScope,
} from "../ports/glucose_sync.js";

export interface SyncLimits {
  /** Simultaneous pages in this process. */
  readonly total: number;
  /** Simultaneous pages of one owner in this process. */
  readonly perOwner: number;
}

const START: SyncPosition = { after: 0n, ceiling: null };

export class GlucoseSynchronizeService {
  private total = 0;
  private readonly owners = new Map<string, number>();

  constructor(
    private readonly snapshot: GlucoseSyncSnapshot,
    private readonly cursors: SyncCursor,
    private readonly limits: SyncLimits,
    private readonly clock: Clock,
  ) {}

  async execute(scope: SyncScope, cursor?: string) {
    const now = this.clock();
    const position =
      cursor === undefined ? START : this.cursors.decode(cursor, scope, now);
    if (!position) return { status: "invalid_cursor" } as const;
    if (!this.enter(scope.ownerId)) return { status: "limit_reached" } as const;
    try {
      return await this.page(scope, position, now);
    } finally {
      this.leave(scope.ownerId);
    }
  }

  private async page(scope: SyncScope, position: SyncPosition, now: Date) {
    const { after } = position;
    const result = await this.snapshot(async (work) => {
      const current = await work.showRevision(scope.ownerId);
      const ceiling = position.ceiling ?? current;
      // A position ahead of the stream belongs to data that no longer exists.
      if (after > ceiling || ceiling > current) return null;
      const readings = await work.synchronizeReadings(
        scope.ownerId,
        { after, ceiling },
        scope.limit + 1,
      );
      return { current, ceiling, readings };
    });
    if (!result) return { status: "invalid_cursor" } as const;

    const { current, ceiling, readings } = result;
    const page = readings.slice(0, scope.limit);
    const last = page.at(-1);
    const next =
      last && readings.length > scope.limit
        ? this.cursors.encode({ after: last.revision, ceiling }, scope, now)
        : null;
    return {
      status: "synchronized",
      items: page.map(({ reading, revision }) => ({
        ...presentReading(reading),
        revision: revision.toString(),
      })),
      revision: ceiling.toString(),
      currentRevision: current.toString(),
      nextCursor: next,
      checkpoint: next
        ? null
        : this.cursors.encode({ after: ceiling, ceiling: null }, scope, now),
    } as const;
  }

  private enter(ownerId: string): boolean {
    const active = this.owners.get(ownerId) ?? 0;
    if (this.total >= this.limits.total || active >= this.limits.perOwner) {
      return false;
    }
    this.total += 1;
    this.owners.set(ownerId, active + 1);
    return true;
  }

  private leave(ownerId: string): void {
    const active = (this.owners.get(ownerId) ?? 1) - 1;
    this.total -= 1;
    if (active > 0) this.owners.set(ownerId, active);
    else this.owners.delete(ownerId);
  }
}
