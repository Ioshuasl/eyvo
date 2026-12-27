import {
  databaseOperation,
  type DatabaseSession,
} from "../../../infra/database/database.js";
import type { XdripSource } from "../ports/glucose_source.js";

const REVOKED_PAGE = 95;

export class GlucoseSourceIndexRepository {
  constructor(private readonly db: Pick<DatabaseSession, "glucoseSource">) {}

  /**
   * Every active source, which must always be reachable for revocation, plus
   * the most recent revoked ones.
   */
  async execute(ownerId: string): Promise<XdripSource[]> {
    const find = (active: boolean) =>
      databaseOperation(() =>
        this.db.glucoseSource.findMany({
          where: {
            ownerId,
            kind: "xdrip",
            credentials: active
              ? { some: { revokedAt: null } }
              : { none: { revokedAt: null } },
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          ...(active ? {} : { take: REVOKED_PAGE }),
          select: {
            id: true,
            createdAt: true,
            credentials: {
              where: { revokedAt: null },
              select: { createdAt: true },
            },
          },
        }),
      );
    // Sequential: inside a transaction both share one connection.
    const sources = [...(await find(true)), ...(await find(false))];
    return sources
      .sort(
        (a, b) =>
          b.createdAt.getTime() - a.createdAt.getTime() ||
          b.id.localeCompare(a.id),
      )
      .map(({ credentials, ...source }) => ({
        ...source,
        credentialCreatedAt: credentials[0]?.createdAt ?? null,
      }));
  }
}
