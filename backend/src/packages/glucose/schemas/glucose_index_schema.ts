import { z } from "zod";
import { utcInstant } from "./glucose_create_schema.js";

export const glucoseIndexSchema = z
  .strictObject({
    limit: z
      .string()
      .regex(/^[1-9][0-9]{0,2}$/)
      .transform(Number)
      .pipe(z.number().max(100))
      .default(25),
    cursor: z.string().min(1).max(512).optional(),
    from: utcInstant.optional(),
    to: utcInstant.optional(),
  })
  .refine(({ from, to }) => !from || !to || from < to, {
    path: ["to"],
    message: "Empty interval",
  });
