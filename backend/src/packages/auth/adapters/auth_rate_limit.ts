import { createHmac } from "node:crypto";
import { z } from "zod";
import type { Clock } from "../../../shared/types/clock.js";
import { normalizeEmail } from "../../user/user_public.js";

const MINUTE_MS = 60_000;
const MAX_KEYS_PER_BUCKET = 4096;
const limit = (fallback: number) =>
  z.coerce.number().int().min(1).max(10_000).default(fallback);
const limits = z.object({
  EYVO_AUTH_REGISTER_IP_LIMIT: limit(10),
  EYVO_AUTH_LOGIN_IP_LIMIT: limit(30),
  EYVO_AUTH_LOGIN_ACCOUNT_LIMIT: limit(10),
  EYVO_AUTH_REFRESH_IP_LIMIT: limit(60),
});

export function readAuthLimits(env: NodeJS.ProcessEnv) {
  const result = limits.safeParse(env);
  if (!result.success) {
    throw new Error(
      "Invalid configuration: " +
        result.error.issues.map((issue) => issue.path.join(".")).join(", "),
    );
  }
  return result.data;
}

type AuthLimits = ReturnType<typeof readAuthLimits>;
type Operation = "register" | "login" | "refresh";

class LimitBucket {
  private readonly entries = new Map<
    string,
    { count: number; until: number }
  >();
  private sweepAt = 0;

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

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
    if (!entry && this.entries.size >= MAX_KEYS_PER_BUCKET) {
      return Math.ceil((this.sweepAt - now) / 1000);
    }
    this.entries.set(key, { count: 1, until: now + this.windowMs });
    return 0;
  }
}

export class AuthRateLimit {
  private readonly ip: Record<Operation, LimitBucket>;
  private readonly account: LimitBucket;

  constructor(
    limits: AuthLimits,
    private readonly secret: Buffer,
    private readonly clock: Clock,
  ) {
    this.ip = {
      register: new LimitBucket(
        limits.EYVO_AUTH_REGISTER_IP_LIMIT,
        15 * MINUTE_MS,
      ),
      login: new LimitBucket(limits.EYVO_AUTH_LOGIN_IP_LIMIT, 15 * MINUTE_MS),
      refresh: new LimitBucket(limits.EYVO_AUTH_REFRESH_IP_LIMIT, MINUTE_MS),
    };
    this.account = new LimitBucket(
      limits.EYVO_AUTH_LOGIN_ACCOUNT_LIMIT,
      15 * MINUTE_MS,
    );
  }

  consumeIp(operation: Operation, address: string): number {
    return this.ip[operation].consume(
      this.protect(address),
      this.clock().getTime(),
    );
  }

  consumeAccount(email: string): number {
    return this.account.consume(
      this.protect(normalizeEmail(email)),
      this.clock().getTime(),
    );
  }

  private protect(value: string): string {
    return createHmac("sha256", this.secret).update(value).digest("base64url");
  }
}
