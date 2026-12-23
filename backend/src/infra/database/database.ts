import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "../../../generated/prisma/client.js";
import { DependencyUnavailable } from "../../shared/errors/dependency_unavailable.js";

export type DatabaseSession = Prisma.TransactionClient;

function connectionFailure(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientInitializationError) return true;
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
    // The pg adapter can propagate connection loss before a SQLSTATE exists.
    const lostConnection =
      /(?:Connection terminated unexpectedly|Connection terminated due to connection timeout|timeout exceeded when trying to connect|Query read timeout)/i;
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
    return `${String(error.meta?.error)} ${error.message}`.includes(
      "Unable to start a transaction in the given time",
    );
  }
  if (error.code === "P2010") {
    const code = error.meta?.code;
    return (
      typeof code === "string" &&
      (code.startsWith("08") ||
        ["57P01", "57P02", "57P03", "53300"].includes(code))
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
  });
  const client = new PrismaClient({ adapter });
  return {
    client,
    transaction: <T>(run: (transaction: DatabaseSession) => Promise<T>) =>
      databaseOperation(() =>
        client.$transaction(run, {
          isolationLevel: "ReadCommitted",
          maxWait: 1500,
          timeout: 5000,
        }),
      ),
    async probe() {
      await client.$queryRaw`SELECT 1`;
    },
    close: () => client.$disconnect(),
  };
}
