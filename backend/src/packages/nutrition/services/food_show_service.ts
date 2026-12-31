import {
  BASE_WEIGHT_GRAMS,
  type FoodPortion,
  proportionalFood,
} from "../models/food.js";
import type { ShowFood } from "../ports/food_read.js";

export class FoodShowService {
  constructor(private readonly showFood: ShowFood) {}

  async execute(id: string, portion: FoodPortion | null) {
    const food = await this.showFood(id);
    if (!food) return { status: "not_found" } as const;
    const proportional = portion && proportionalFood(food, portion);
    if (portion && !proportional) return { status: "unknown_measure" } as const;
    return {
      status: "found",
      food: { ...food, baseWeightGrams: BASE_WEIGHT_GRAMS, proportional },
    } as const;
  }
}
