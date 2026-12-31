import { z } from "zod";
import { normalizeSearch } from "../models/food.js";

export const SEARCH_MIN = 2;
export const SEARCH_MAX = 80;
export const CATEGORY_PATTERN = "^[a-z][a-z0-9_]{0,39}$";

export const foodIndexSchema = z.strictObject({
  q: z
    .string()
    .max(SEARCH_MAX)
    .refine((text) => !/[\p{Cc}\p{Surrogate}]/u.test(text), {
      message: "Invalid characters",
    })
    .transform(normalizeSearch)
    .refine((text) => text.length >= SEARCH_MIN, { message: "Too short" })
    .optional(),
  category: z.string().regex(new RegExp(CATEGORY_PATTERN)).optional(),
  sourceId: z
    .uuid()
    .transform((value) => value.toLowerCase())
    .optional(),
  limit: z
    .string()
    .regex(/^[1-9][0-9]{0,2}$/)
    .transform(Number)
    .pipe(z.number().max(100))
    .default(25),
  cursor: z.string().min(1).max(512).optional(),
});
