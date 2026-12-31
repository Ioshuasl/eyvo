import { z } from "zod";
import type { ChangeNotification } from "../ports/glucose_delivery.js";

const MESSAGE_MAX = 1024;
const REVISION_MAX = 2n ** 63n - 1n;

const notification = z.strictObject({
  version: z.literal(1),
  eventId: z.uuid(),
  streamId: z.uuid(),
  revision: z
    .string()
    .regex(/^[1-9]\d{0,18}$/)
    .refine((revision) => BigInt(revision) <= REVISION_MAX),
  occurredAt: z.iso.datetime(),
});

/** Null for anything that is not a notification written by the worker. */
export function parseChange(message: string): ChangeNotification | null {
  if (message.length > MESSAGE_MAX) return null;
  try {
    return notification.safeParse(JSON.parse(message)).data ?? null;
  } catch {
    return null;
  }
}
