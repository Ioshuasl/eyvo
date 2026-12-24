import { FixedWindowLimit } from "../../../../shared/utils/fixed_window_limit.js";
import type { XdripLimits } from "./xdrip_limits.js";

export const KNOWN_MAX = 4096;
const KNOWN_TTL_MS = 60 * 60_000;
const ALL = "all";

export type Admission =
  | { status: "refused"; retryAfter: number }
  | {
      status: "admitted";
      /**
       * To call with the outcome of the database lookup. Returns the seconds to
       * wait when the source is over its request limit, otherwise 0.
       */
      succeed(sourceId: string): number;
      /** True when the rejection must be answered as throttling. */
      reject(): boolean;
      /** The lookup itself failed: nothing is learned or counted. */
      abort(): void;
    };

/**
 * Decides, before any database access, which credential lookups may happen.
 *
 * It never authorizes: every admitted request is still checked against the
 * database, so revocation is immediate. It only remembers which digests were
 * recently valid, so that failures of others cannot lock them out.
 */
export class XdripAdmission {
  private readonly known = new Map<
    string,
    { sourceId: string; until: number }
  >();
  private readonly failures: FixedWindowLimit;
  private readonly probes: FixedWindowLimit;
  private readonly unknown: FixedWindowLimit;
  private readonly requests: FixedWindowLimit;

  constructor(limits: XdripLimits) {
    this.failures = new FixedWindowLimit(limits.failures, 15 * 60_000);
    this.probes = new FixedWindowLimit(limits.probes, 60_000);
    this.unknown = new FixedWindowLimit(limits.unknown, 60_000);
    this.requests = new FixedWindowLimit(limits.requests, 60_000);
  }

  /** Recognized digests currently held. */
  get knownSize(): number {
    return this.known.size;
  }

  admit(digest: string, address: string, now: number): Admission {
    const entry = this.known.get(digest);
    if (entry && entry.until > now) {
      // Counted before the lookup, so a burst cannot all reach the database.
      const wait = this.requests.consume(entry.sourceId, now);
      if (wait) return { status: "refused", retryAfter: wait };
      return {
        status: "admitted",
        succeed: (sourceId) => {
          this.remember(digest, sourceId, now);
          return 0;
        },
        reject: () => {
          this.known.delete(digest);
          this.failures.consume(address, now);
          return false;
        },
        abort: () => this.requests.refund(entry.sourceId, now),
      };
    }
    this.known.delete(digest);
    // Reserved before the lookup, so that a burst cannot outrun the count.
    const wait = this.failures.consume(address, now);
    const probing = wait > 0;
    if (probing && this.probes.consume(address, now)) {
      return { status: "refused", retryAfter: wait };
    }
    const spent = probing ? this.probes : this.failures;
    const busy = this.unknown.consume(ALL, now);
    if (busy) {
      spent.refund(address, now);
      return { status: "refused", retryAfter: busy };
    }
    const refund = () => {
      spent.refund(address, now);
      this.unknown.refund(ALL, now);
    };
    return {
      status: "admitted",
      succeed: (sourceId) => {
        refund();
        this.remember(digest, sourceId, now);
        return this.requests.consume(sourceId, now);
      },
      reject: () => probing,
      abort: refund,
    };
  }

  private remember(digest: string, sourceId: string, now: number): void {
    this.known.delete(digest);
    if (this.known.size >= KNOWN_MAX) {
      const oldest = this.known.keys().next();
      if (!oldest.done) this.known.delete(oldest.value);
    }
    this.known.set(digest, { sourceId, until: now + KNOWN_TTL_MS });
  }
}
