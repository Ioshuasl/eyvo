import type { StreamMessage } from "../../../../shared/contracts/stream.js";

const EVENT_NAME = /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*$/;
const EVENT_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * One SSE frame. The name and the id accept no line break, and JSON escapes
 * the ones inside strings, so no content can start another field or frame.
 */
export function serializeEvent({ event, id, data }: StreamMessage): string {
  if (!EVENT_NAME.test(event)) throw new TypeError("Invalid SSE event name");
  if (id !== undefined && !EVENT_ID.test(id)) {
    throw new TypeError("Invalid SSE event id");
  }
  // Throws on bigint: revisions must be converted to text by the producer.
  const json = JSON.stringify(data);
  if (json === undefined) throw new TypeError("Invalid SSE event data");
  const identifier = id === undefined ? "" : `id: ${id}\n`;
  return `event: ${event}\n${identifier}data: ${json}\n\n`;
}

export const HEARTBEAT_FRAME = ": heartbeat\n\n";
