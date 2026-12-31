import type { DatabaseSession } from "../../../infra/database/database.js";
import {
  administrationSelection,
  toAdministration,
} from "../mappers/insulin_administration_mapper.js";
import type { InsulinAdministration } from "../models/insulin_administration.js";

export class InsulinAdministrationFindRepository {
  constructor(
    private readonly db: Pick<DatabaseSession, "insulinAdministration">,
  ) {}

  async execute(
    ownerId: string,
    externalId: string,
  ): Promise<InsulinAdministration | null> {
    const row = await this.db.insulinAdministration.findUnique({
      where: { ownerId_externalId: { ownerId, externalId } },
      select: administrationSelection,
    });
    return row && toAdministration(row);
  }
}
