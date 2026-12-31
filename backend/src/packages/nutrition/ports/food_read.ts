import type { FoodDetails, FoodSummary } from "../models/food.js";

export interface FoodFilter {
  /** Normalized terms separated by one space; every term must be present. */
  readonly search: string | null;
  readonly category: string | null;
  readonly sourceId: string | null;
}

export interface FoodCursorScope extends FoodFilter {
  readonly userId: string;
  readonly limit: number;
}

/** Published foods only, ordered by normalized name and id. */
export type IndexFoods = (
  filter: FoodFilter,
  take: number,
  afterId: string | null,
) => Promise<FoodSummary[]>;

/** Null when the food does not exist or is not published. */
export type ShowFood = (id: string) => Promise<FoodDetails | null>;

export interface FoodCursor {
  /** Returns the id of the last food read, or null when it is not valid. */
  decode(cursor: string, scope: FoodCursorScope, now: Date): string | null;
  encode(foodId: string, scope: FoodCursorScope, now: Date): string;
}
