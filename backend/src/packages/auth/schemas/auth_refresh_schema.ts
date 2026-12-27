import { z } from "zod";

export const authRefreshSchema = z.strictObject({
  refreshToken: z.string().min(1),
});
