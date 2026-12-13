import type { Response } from "express";
import { problem } from "../http/responses/problem.js";
export type Probe = () => Promise<void>;
function success(res: Response, status: "live" | "ready") {
  res.json({ data: { status }, meta: { requestId: res.locals.requestId } });
}
export class HealthController {
  constructor(private readonly probe: Probe) {}
  live(res: Response) {
    success(res, "live");
  }
  async ready(res: Response) {
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.probe(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("timeout")), 2000);
        }),
      ]);
    } catch {
      problem(res, 503, "DEPENDENCY_UNAVAILABLE", "Service Unavailable");
      return;
    } finally {
      clearTimeout(timer);
    }
    success(res, "ready");
  }
}
