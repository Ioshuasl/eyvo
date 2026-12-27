import { driverFailure } from "../database/driver_failure.js";

/**
 * What identifies an unexpected error in the logs. Messages and metadata stay
 * out: they can carry clinical values, credentials or connection strings.
 */
export function errorSummary(error: unknown) {
  // A wrapped failure, such as DependencyUnavailable, is known by its cause.
  const source =
    error instanceof Error && error.cause !== undefined ? error.cause : error;
  const code =
    source instanceof Error && "code" in source ? source.code : undefined;
  return {
    error: error instanceof Error ? error.constructor.name : typeof error,
    code:
      typeof code === "string" && /^[A-Z][A-Z0-9_]{2,39}$/.test(code)
        ? code
        : undefined,
    sqlState: driverFailure(source).sqlState ?? driverFailure(error).sqlState,
  };
}
