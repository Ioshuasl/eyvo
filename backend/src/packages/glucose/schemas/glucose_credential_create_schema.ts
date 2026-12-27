import { z } from "zod";

export const glucoseCredentialCreateSchema = z.strictObject({ id: z.uuid() });
