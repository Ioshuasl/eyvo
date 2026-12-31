import type { DatabaseSession } from "../../../infra/database/database.js";
import {
  administrationSelection,
  toAdministration,
} from "../mappers/insulin_administration_mapper.js";
import type { InsulinAdministration } from "../models/insulin_administration.js";

export class InsulinAdministrationShowRepository {
  constructor(
    private readonly db: Pick<DatabaseSession, "insulinAdministration">,
  ) {}

  async execute(ownerId: string, id: string): Promise<InsulinAdministration> {
    return toAdministration(
      await this.db.insulinAdministration.findUniqueOrThrow({
        where: { ownerId_id: { ownerId, id } },
        select: administrationSelection,
      }),
    );
  }
}
