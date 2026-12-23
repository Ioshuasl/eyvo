import { z } from "zod";

export const glucoseCredentialDeleteSchema = z.strictObject({ id: z.uuid() });
