import { z } from "zod";

export const bounded = (min: number, max: number, fallback: number) =>
  z.coerce.number().int().min(min).max(max).default(fallback);

export const redisUrl = z
  .url({ protocol: /^rediss?$/ })
  .refine((s) => !!URL.parse(s)?.hostname);

/** Keeps the keys and channels of each deployment apart. */
export const queuePrefix = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,31}$/)
  .default("eyvo");
