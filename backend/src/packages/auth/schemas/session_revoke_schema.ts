import { z } from "zod";
import { UUID } from "../../../shared/identifiers/uuid.js";

export const sessionRevokeSchema = z.strictObject({
  sessionId: z.string().toLowerCase().regex(UUID),
});
