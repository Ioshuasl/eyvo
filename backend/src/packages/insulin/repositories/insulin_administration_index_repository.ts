import {
  databaseOperation,
  type DatabaseSession,
} from "../../../infra/database/database.js";
import {
  administrationSelection,
  toAdministration,
} from "../mappers/insulin_administration_mapper.js";
import type { InsulinAdministration } from "../models/insulin_administration.js";
import type {
  AdministrationPosition,
  CursorScope,
} from "../ports/insulin_page.js";

export class InsulinAdministrationIndexRepository {
  constructor(
    private readonly db: Pick<DatabaseSession, "insulinAdministration">,
  ) {}

  async execute(
    { ownerId, from, to }: CursorScope,
    take: number,
    after: AdministrationPosition | null,
  ): Promise<InsulinAdministration[]> {
    const rows = await databaseOperation(() =>
      this.db.insulinAdministration.findMany({
        where: {
          ownerId,
          administeredAt: { ...(from && { gte: from }), ...(to && { lt: to }) },
          ...(after && {
            OR: [
              { administeredAt: { lt: after.administeredAt } },
              { administeredAt: after.administeredAt, id: { lt: after.id } },
            ],
          }),
        },
        orderBy: [{ administeredAt: "desc" }, { id: "desc" }],
        take,
        select: administrationSelection,
      }),
    );
    return rows.map(toAdministration);
  }
}
