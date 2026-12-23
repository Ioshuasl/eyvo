const MINUTE_MS = 60_000;
const MAX_KEYS = 4096;

/** In-memory fixed window counter with a bounded number of keys (single instance). */
export class FixedWindowLimit {
  private readonly entries = new Map<
    string,
    { count: number; until: number }
  >();
  private sweepAt = 0;

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  /** Counts one use. Returns the seconds to wait when it is refused. */
  consume(key: string, now: number): number {
    if (now >= this.sweepAt) {
      for (const [id, entry] of this.entries) {
        if (entry.until <= now) this.entries.delete(id);
      }
      this.sweepAt = now + MINUTE_MS;
    }
    const entry = this.entries.get(key);
    if (entry && entry.until > now) {
      if (entry.count >= this.limit)
        return Math.ceil((entry.until - now) / 1000);
      entry.count++;
      return 0;
    }
    if (!entry && this.entries.size >= MAX_KEYS) {
      return Math.ceil((this.sweepAt - now) / 1000);
    }
    this.entries.set(key, { count: 1, until: now + this.windowMs });
    return 0;
  }
}
