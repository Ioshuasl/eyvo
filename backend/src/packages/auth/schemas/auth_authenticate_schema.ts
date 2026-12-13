import { z } from "zod";
import { identityEmail, identityPassword } from "./auth_register_schema.js";

export const authAuthenticateSchema = z.strictObject({
  email: identityEmail,
  password: identityPassword,
});
