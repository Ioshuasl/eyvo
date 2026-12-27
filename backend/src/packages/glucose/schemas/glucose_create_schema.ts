import { z } from "zod";
import { canonicalDecimal } from "../models/glucose_reading.js";

// Technical bounds of the column, not clinical limits: numeric(12,4).
export const VALUE_PATTERN = "^(0|[1-9][0-9]{0,7})(\\.[0-9]{1,4})?$";
export const KEY_PATTERN = "^[A-Za-z0-9._:-]{8,128}$";
export const NOTES_MAX = 500;

/** Accepts only UTC with at most millisecond precision, so nothing is rounded. */
export const utcInstant = z.iso
  .datetime()
  .regex(/^(19|[2-9][0-9])[0-9]{2}-[^.]*(\.[0-9]{1,3})?Z$/)
  .transform((value) => new Date(value));

export const glucoseCreateKeySchema = z.strictObject({
  "Idempotency-Key": z.string().regex(new RegExp(KEY_PATTERN)),
});

export const glucoseCreateSchema = z.strictObject({
  externalId: z.uuid().transform((value) => value.toLowerCase()),
  measuredAt: utcInstant,
  value: z
    .string()
    .regex(new RegExp(VALUE_PATTERN))
    .transform(canonicalDecimal)
    .refine((value) => value !== "0", { message: "Must be positive" }),
  unit: z.enum(["mg/dL", "mmol/L"]),
  notes: z
    .string()
    .min(1)
    .refine(
      (notes) =>
        Array.from(notes).length <= NOTES_MAX &&
        !/[\0\p{Surrogate}]/u.test(notes),
      { message: "Invalid notes" },
    )
    .nullish()
    .transform((notes) => notes ?? null),
});
