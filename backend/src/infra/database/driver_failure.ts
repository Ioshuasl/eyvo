const property = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null
    ? Reflect.get(value, key)
    : undefined;

/**
 * What the pg adapter reports about a failure: its kind and, when PostgreSQL
 * answered, the SQLSTATE. Prisma keeps it in the metadata of its own errors;
 * inside a transaction the adapter error can also arrive as it is.
 */
export function driverFailure(error: unknown): {
  kind?: string;
  sqlState?: string;
} {
  const adapterError =
    property(property(error, "meta"), "driverAdapterError") ?? error;
  const cause = property(adapterError, "cause");
  const kind = property(cause, "kind");
  const code = property(cause, "originalCode") ?? property(cause, "code");
  return {
    ...(typeof kind === "string" && { kind }),
    ...(typeof code === "string" &&
      /^[0-9A-Z]{5}$/.test(code) && { sqlState: code }),
  };
}
