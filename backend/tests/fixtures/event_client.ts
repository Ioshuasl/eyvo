import { request, type IncomingHttpHeaders } from "node:http";
import { until } from "./until.js";

/** Raw HTTP client: keeps each frame exactly as it was received. */
export async function connectEvents(
  url: string,
  headers: Record<string, string>,
  method = "GET",
) {
  let text = "";
  let ended = false;
  let clean = false;
  const req = request(url, { method, headers, agent: false });
  req.on("error", () => (ended = true));
  const response = await new Promise<{
    status: number;
    headers: IncomingHttpHeaders;
  }>((resolve, reject) => {
    req.once("error", reject);
    req.once("response", (res) => {
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => (text += chunk));
      res.on("end", () => (clean = true));
      res.on("error", () => undefined);
      res.on("close", () => (ended = true));
      resolve({ status: res.statusCode ?? 0, headers: res.headers });
    });
    req.end();
  });
  const frames = () => text.split("\n\n").slice(0, -1);
  const revisions = () =>
    frames().flatMap((frame) => {
      const match = /^event: glucose\.changed\nid: (\d+)\n/.exec(frame);
      return match?.[1] ? [match[1]] : [];
    });
  return {
    ...response,
    text: () => text,
    frames,
    revisions,
    ended: () => ended,
    /** The server finished the response instead of cutting the connection. */
    clean: () => clean,
    close: () => req.destroy(),
    ready: () => until(() => frames().length > 0, "ready"),
    sees: (revision: string) =>
      until(() => revisions().includes(revision), `revision ${revision}`),
    end: (timeoutMs?: number) => until(() => ended, "stream end", timeoutMs),
  };
}

export type EventClient = Awaited<ReturnType<typeof connectEvents>>;
