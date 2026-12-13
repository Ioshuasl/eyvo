import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../../generated/prisma/client.js";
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
    async probe() {
      await client.$queryRaw`SELECT 1`;
    },
    close: () => client.$disconnect(),
  };
}
