import { z } from "zod";

/** xDrip queues at most 300 readings, 300 tests and 300 calibrations (×2). */
export const ENTRIES_MAX = 1500;
export const ENTRIES_BYTES = "1mb";

// Entries are judged one by one, so that a bad one does not block the queue.
export const glucoseIngestSchema = z.array(z.unknown()).max(ENTRIES_MAX);
