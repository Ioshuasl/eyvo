import { setTimeout as delay } from "node:timers/promises";

/** Waits for a condition; fails with its label instead of hanging. */
export async function until(
  check: () => unknown,
  label: string,
  timeoutMs = 10_000,
): Promise<void> {
  const end = performance.now() + timeoutMs;
  while (!(await check())) {
    if (performance.now() > end) throw new Error(`Timed out: ${label}`);
    await delay(10);
  }
}
