import type { Clock } from "../../../shared/types/clock.js";
import type {
  FoodCursor,
  FoodCursorScope,
  IndexFoods,
} from "../ports/food_read.js";

export class FoodIndexService {
  constructor(
    private readonly indexFoods: IndexFoods,
    private readonly cursors: FoodCursor,
    private readonly clock: Clock,
  ) {}

  /** Returns null when the cursor is invalid, expired or of another scope. */
  async execute(scope: FoodCursorScope, cursor?: string) {
    const now = this.clock();
    const afterId = cursor ? this.cursors.decode(cursor, scope, now) : null;
    if (cursor && !afterId) return null;
    const foods = await this.indexFoods(scope, scope.limit + 1, afterId);
    const items = foods.slice(0, scope.limit);
    const last = items.at(-1);
    return {
      items,
      nextCursor:
        last && foods.length > scope.limit
          ? this.cursors.encode(last.id, scope, now)
          : null,
    };
  }
}
