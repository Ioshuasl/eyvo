import type { ServerResponse } from "node:http";
import type { Clock } from "../../../../shared/types/clock.js";
import { HEARTBEAT_FRAME } from "./sse_event_serializer.js";
import { SseResponse } from "./sse_response.js";

export type SseCloseReason =
  | "client_closed"
  | "expired"
  | "unauthorized"
  | "authorization_unavailable"
  | "events_unavailable"
  | "lease_lost"
  | "slow_client"
  | "refused"
  | "shutdown"
  | "failed";

export interface SseConnectionOptions {
  readonly expiresAt: Date;
  /** Current authorization; rejects when it cannot be verified in time. */
  readonly authorize: () => Promise<boolean>;
  readonly heartbeatMs: number;
  readonly blockedMs: number;
  readonly clock: Clock;
  readonly onClose: (reason: SseCloseReason) => void;
}

/** Bounds how long a busy channel can postpone a write. */
const MAX_RECHECKS = 5;

interface PendingFrame {
  readonly revision: bigint;
  readonly frame: string;
}

/**
 * One stream. A single loop does all the writing: it checks the authorization,
 * writes at most one frame and waits for it to be accepted. While it is busy,
 * notifications only replace the pending one, so memory use is constant.
 */
export class SseConnection {
  private state: "opening" | "open" | "closed" = "opening";
  private reason: SseCloseReason | undefined;
  private readonly response: SseResponse;
  private readonly expiry: NodeJS.Timeout;
  private heartbeat: NodeJS.Timeout | undefined;
  private heartbeatDue = false;
  private pending: PendingFrame | undefined;
  /** Greatest revision accepted, sent or pending. */
  private latest = -1n;
  private writing = false;
  private loop: Promise<void> = Promise.resolve();

  constructor(
    res: ServerResponse,
    private readonly options: SseConnectionOptions,
  ) {
    this.response = new SseResponse(res, () => this.close("client_closed"));
    this.expiry = setTimeout(
      () => this.close("expired"),
      options.expiresAt.getTime() - options.clock().getTime(),
    );
  }

  /** Why it closed, or undefined while it did not. */
  get closed(): SseCloseReason | undefined {
    if (!this.reason && this.response.gone) this.close("client_closed");
    return this.reason;
  }

  /** Resolves when an opened stream has ended and its last query returned. */
  async settled(): Promise<void> {
    if (this.heartbeat) await Promise.all([this.loop, this.response.done]);
  }

  /** Sends the headers and the first frame. The caller has just authorized. */
  start(firstFrame: string): void {
    if (this.state !== "opening") return;
    this.state = "open";
    this.response.open();
    this.heartbeat = setInterval(() => {
      this.heartbeatDue = true;
      this.wake();
    }, this.options.heartbeatMs);
    this.wake(firstFrame);
  }

  offer(revision: bigint, frame: string): "queued" | "coalesced" | "stale" {
    if (this.state === "closed" || revision <= this.latest) return "stale";
    const outcome = this.pending ? "coalesced" : "queued";
    this.latest = revision;
    this.pending = { revision, frame };
    this.wake();
    return outcome;
  }

  close(reason: SseCloseReason): void {
    if (this.state === "closed") return;
    const opened = this.state === "open";
    this.state = "closed";
    this.reason = reason;
    this.pending = undefined;
    clearTimeout(this.expiry);
    clearInterval(this.heartbeat);
    // Before the headers, the HTTP layer still answers with a normal problem.
    if (opened) {
      if (reason === "slow_client" || reason === "failed") {
        this.response.destroy();
      } else if (reason !== "client_closed") {
        this.response.end();
      }
    }
    this.options.onClose(reason);
  }

  private wake(firstFrame?: string): void {
    if (this.writing || this.state !== "open") return;
    this.writing = true;
    this.loop = this.write(firstFrame).catch(() => this.close("failed"));
  }

  private async write(firstFrame?: string): Promise<void> {
    try {
      if (firstFrame) await this.send(firstFrame);
      let rechecks = 0;
      while (this.isOpen() && (this.pending || this.heartbeatDue)) {
        const checked = this.pending;
        if (!(await this.authorized()) || !this.isOpen()) return;
        // Nothing else runs between this check and the write below. What came
        // during the check needs one of its own.
        if (this.pending !== checked && rechecks++ < MAX_RECHECKS) continue;
        rechecks = 0;
        if (!checked) this.heartbeatDue = false;
        else if (this.pending === checked) this.pending = undefined;
        await this.send(checked?.frame ?? HEARTBEAT_FRAME);
      }
    } finally {
      // In the same step in which the loop saw nothing to do: no lost wake-up.
      this.writing = false;
    }
  }

  private async authorized(): Promise<boolean> {
    try {
      if (await this.options.authorize()) return true;
      this.close("unauthorized");
    } catch {
      this.close("authorization_unavailable");
    }
    return false;
  }

  private async send(frame: string): Promise<void> {
    const timer = setTimeout(
      () => this.close("slow_client"),
      this.options.blockedMs,
    );
    try {
      await this.response.write(frame);
    } finally {
      clearTimeout(timer);
    }
  }

  private isOpen(): boolean {
    return this.state === "open";
  }
}
