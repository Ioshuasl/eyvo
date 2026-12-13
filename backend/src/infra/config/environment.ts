import { z } from "zod";
const environment = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("production"),
    PORT: z.coerce.number().int().min(0).max(65535).default(3000),
    DATABASE_URL: z
      .url({ protocol: /^postgres(ql)?$/ })
      .refine((s) => !!URL.parse(s)?.hostname),
  })
  .refine(({ PORT, NODE_ENV }) => PORT > 0 || NODE_ENV === "test", {
    path: ["PORT"],
  });
export function readEnvironment(input: NodeJS.ProcessEnv) {
  const result = environment.safeParse(input);
  if (!result.success)
    throw new Error(
      "Invalid configuration: " +
        result.error.issues.map((i) => i.path.join(".")).join(", "),
    );
  return result.data;
}
