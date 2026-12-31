import {
  databaseOperation,
  type DatabaseSession,
} from "../../../infra/database/database.js";
import type { FoodSummary } from "../models/food.js";
import type { FoodFilter } from "../ports/food_read.js";

interface FoodSummaryRow {
  readonly id: string;
  readonly name: string;
  readonly category: string | null;
  readonly externalCode: string;
  readonly sourceId: string;
  readonly sourceName: string;
  readonly sourceVersion: string;
  readonly sourceReference: string;
}

export class FoodIndexRepository {
  constructor(private readonly db: Pick<DatabaseSession, "$queryRaw">) {}

  async execute(
    { search, category, sourceId }: FoodFilter,
    take: number,
    afterId: string | null,
  ): Promise<FoodSummary[]> {
    // strpos has no wildcards, so % and _ are searched literally.
    const rows = await databaseOperation(
      () => this.db.$queryRaw<FoodSummaryRow[]>`
        SELECT f.id, f.name, f.category,
               f.external_code AS "externalCode",
               s.id AS "sourceId",
               s.name AS "sourceName",
               s.version AS "sourceVersion",
               s.reference AS "sourceReference"
        FROM nutrition_foods f
        JOIN nutrition_sources s ON s.id = f.source_id
        WHERE f.status = 'published'
          AND (${category}::text IS NULL OR f.category = ${category}::text)
          AND (${sourceId}::uuid IS NULL OR f.source_id = ${sourceId}::uuid)
          AND NOT EXISTS (
            SELECT 1
            FROM unnest(string_to_array(${search ?? ""}::text, ' ')) AS t(term)
            WHERE strpos(f.search_name, t.term) = 0
          )
          AND (
            ${afterId}::uuid IS NULL
            OR (f.search_name, f.id) > (
              SELECT p.search_name, p.id
              FROM nutrition_foods p
              WHERE p.id = ${afterId}::uuid
            )
          )
        ORDER BY f.search_name, f.id
        LIMIT ${take}::int`,
    );
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      category: row.category,
      externalCode: row.externalCode,
      source: {
        id: row.sourceId,
        name: row.sourceName,
        version: row.sourceVersion,
        reference: row.sourceReference,
      },
    }));
  }
}
