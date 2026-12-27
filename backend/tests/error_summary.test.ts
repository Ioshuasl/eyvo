import { expect, test } from "vitest";
import { errorSummary } from "../src/infra/observability/error_summary.js";
import { DependencyUnavailable } from "../src/shared/errors/dependency_unavailable.js";

test("identifies an error without its text or metadata", () => {
  class DriverError extends Error {
    code = "P2010";
    meta = {
      values: ["123 mg/dL"],
      driverAdapterError: {
        cause: { originalCode: "23514", originalMessage: "123 mg/dL" },
      },
    };
  }
  const cause = new DriverError("value 123 mg/dL of a@example.invalid");
  const known = { code: "P2010", sqlState: "23514" };
  expect(errorSummary(cause)).toEqual({ error: "DriverError", ...known });
  expect(errorSummary(new DependencyUnavailable({ cause }))).toEqual({
    error: "DependencyUnavailable",
    ...known,
  });
  // The adapter error can also arrive without the Prisma one around it.
  const adapter = new Error("x", { cause: { originalCode: "40001" } });
  expect(errorSummary(adapter)).toEqual({ error: "Error", sqlState: "40001" });
  // A free text in place of a code is not trusted.
  expect(
    errorSummary(Object.assign(new Error("x"), { code: "a@example.invalid" })),
  ).toEqual({ error: "Error" });
  expect(errorSummary("123 mg/dL")).toEqual({ error: "string" });
});
