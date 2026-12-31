import type { ServerResponse } from "node:http";

const END_TIMEOUT_MS = 1000;

/** The HTTP side of one stream: headers, one frame at a time and its end. */
export class SseResponse {
  private settle: (() => void) | undefined;
  /** Resolves when nothing else will be written, sent or not. */
  readonly done: Promise<void>;

  constructor(
    private readonly res: ServerResponse,
    onClose: () => void,
  ) {
    // "close" always follows an error and is where the resources are released.
    res.on("error", () => undefined);
    // The response, not the request: a GET request ends as soon as it is read.
    this.done = new Promise((resolve) => {
      res.once("close", () => {
        this.settle?.();
        onClose();
        resolve();
      });
    });
  }

  /** The connection was lost before anyone could listen for its end. */
  get gone(): boolean {
    return this.res.destroyed;
  }

  open(): void {
    this.res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-store, no-transform",
      "X-Accel-Buffering": "no",
    });
    this.res.flushHeaders();
  }

  /**
   * Resolves when the operating system took the whole frame and, if the buffer
   * was full, after "drain". Also resolves when the connection ends.
   */
  write(frame: string): Promise<void> {
    return new Promise((resolve) => {
      let pending = 1;
      const step = () => {
        if (--pending === 0) finish();
      };
      const finish = () => {
        this.settle = undefined;
        this.res.off("drain", step);
        resolve();
      };
      this.settle = finish;
      if (!this.res.write(frame, "utf8", step)) {
        pending++;
        this.res.once("drain", step);
      }
    });
  }

  /** Ends the stream cleanly, but does not wait long for a stuck client. */
  end(): void {
    const timer = setTimeout(() => this.res.destroy(), END_TIMEOUT_MS);
    timer.unref();
    this.res.once("close", () => clearTimeout(timer));
    this.res.once("finish", () => clearTimeout(timer));
    this.res.end();
  }

  destroy(): void {
    this.res.destroy();
  }
}
