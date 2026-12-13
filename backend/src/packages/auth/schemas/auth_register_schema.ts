import { z } from "zod";
import { normalizeEmail } from "../../user/user_public.js";

export const identityEmail = z
  .string()
  .transform(normalizeEmail)
  .pipe(z.email().max(254));
export const identityPassword = z
  .string()
  .min(1)
  .refine((password) => !/\p{Surrogate}/u.test(password), {
    message: "Invalid Unicode password",
  });

export const authRegisterSchema = z.strictObject({
  email: identityEmail,
  password: identityPassword.refine(
    (password) => {
      const length = Array.from(password).length;
      return length >= 15 && length <= 128;
    },
    { message: "Invalid password length" },
  ),
});
