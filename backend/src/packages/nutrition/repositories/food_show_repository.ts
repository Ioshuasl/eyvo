import {
  databaseOperation,
  type DatabaseSession,
} from "../../../infra/database/database.js";
import { foodSelection, toFoodDetails } from "../mappers/food_mapper.js";
import type { FoodDetails } from "../models/food.js";

export class FoodShowRepository {
  constructor(private readonly db: Pick<DatabaseSession, "food">) {}

  async execute(id: string): Promise<FoodDetails | null> {
    const row = await databaseOperation(() =>
      this.db.food.findFirst({
        where: { id, status: "published" },
        select: foodSelection,
      }),
    );
    return row && toFoodDetails(row);
  }
}
