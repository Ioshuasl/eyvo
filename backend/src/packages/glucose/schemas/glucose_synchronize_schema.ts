import { z } from "zod";

export const glucoseSynchronizeSchema = z.strictObject({
  limit: z
    .string()
    .regex(/^[1-9][0-9]{0,2}$/)
    .transform(Number)
    .pipe(z.number().max(100))
    .default(25),
  cursor: z.string().min(1).max(512).optional(),
});
