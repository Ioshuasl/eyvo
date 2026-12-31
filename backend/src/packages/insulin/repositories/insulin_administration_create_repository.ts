import type { DatabaseSession } from "../../../infra/database/database.js";
import {
  administrationSelection,
  toAdministration,
} from "../mappers/insulin_administration_mapper.js";
import type { InsulinAdministration } from "../models/insulin_administration.js";
import type { NewAdministration } from "../ports/insulin_write.js";

export class InsulinAdministrationCreateRepository {
  constructor(
    private readonly db: Pick<DatabaseSession, "insulinAdministration">,
  ) {}

  async execute(
    administration: NewAdministration,
  ): Promise<InsulinAdministration> {
    return toAdministration(
      await this.db.insulinAdministration.create({
        data: administration,
        select: administrationSelection,
      }),
    );
  }
}
