import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "../../../generated/prisma/client.js";
import { DependencyUnavailable } from "../../shared/errors/dependency_unavailable.js";
import { driverFailure } from "./driver_failure.js";

export type DatabaseSession = Prisma.TransactionClient;

/** Connection loss, shutdown, exhaustion and cancelled (timed out) statements. */
const UNAVAILABLE = /^(?:08...|57014|57P0[123]|53300)$/;
/** The same, when the connection broke before PostgreSQL could answer. */
const UNREACHABLE = new Set([
  "ConnectionClosed",
  "DatabaseNotReachable",
  "SocketTimeout",
]);
/**
 * Socket failures the pg adapter does not translate: the AggregateError of a
 * host with several addresses has only a code, and EPIPE is not in its list.
 * Prisma keeps that code, either in the original error or in its own.
 */
const SOCKET_FAILURES = new Set([
  "ECONNABORTED",
  "ECONNREFUSED",
  "ECONNRESET",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
  "EPIPE",
  "ETIMEDOUT",
]);

function socketFailure(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    typeof error.code === "string" &&
    SOCKET_FAILURES.has(error.code)
  );
}

function connectionFailure(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientInitializationError) return true;
  if (socketFailure(error)) return true;
  const { kind = "", sqlState = "" } = driverFailure(error);
  if (UNREACHABLE.has(kind) || UNAVAILABLE.test(sqlState)) return true;
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
    // The pg adapter can propagate connection loss before a SQLSTATE exists.
    const lostConnection =
      /(?:Connection terminated unexpectedly|Connection terminated due to connection timeout|timeout exceeded when trying to connect|Query read timeout|Client has encountered a connection error)/i;
    return (
      (error instanceof Prisma.PrismaClientUnknownRequestError ||
        (error instanceof Error && error.constructor === Error)) &&
      lostConnection.test(error.message)
    );
  }
  if (
    ["P1001", "P1002", "P1008", "P1017", "P2024", "P2037"].includes(error.code)
  )
    return true;
  if (error.code === "P2028") {
    // Prisma 7 leaves meta empty here and states the reason in the message.
    return /Unable to start a transaction in the given time|expired transaction/.test(
      `${String(error.meta?.error)} ${error.message}`,
    );
  }
  return false;
}

export async function databaseOperation<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (connectionFailure(error)) {
      throw new DependencyUnavailable({ cause: error });
    }
    throw error;
  }
}

export function createDatabase(connectionString: string) {
  const adapter = new PrismaPg({
    connectionString,
    max: 4,
    connectionTimeoutMillis: 1500,
    statement_timeout: 1500,
    query_timeout: 1800,
    // The adapter sends and reads instants without an offset, assuming UTC.
    options: "-c TimeZone=UTC",
  });
  const client = new PrismaClient({ adapter });
  const transaction =
    (isolationLevel: "ReadCommitted" | "RepeatableRead") =>
    <T>(run: (transaction: DatabaseSession) => Promise<T>) =>
      databaseOperation(() =>
        client.$transaction(run, {
          isolationLevel,
          maxWait: 1500,
          timeout: 5000,
        }),
      );
  return {
    client,
    transaction: transaction("ReadCommitted"),
    /** For reads only: every query of `run` sees the same committed state. */
    snapshot: transaction("RepeatableRead"),
    async probe() {
      await client.$queryRaw`SELECT 1`;
    },
    close: () => client.$disconnect(),
  };
}
