import type { Response } from "express";
import { authenticatedSubject } from "../../../infra/http/middlewares/authenticated_request.js";
import { invalidField } from "../../../infra/http/middlewares/identity_input.js";
import { HttpProblem } from "../../../infra/http/responses/http_problem.js";
import { success } from "../../../infra/http/responses/success.js";
import type { FoodPortion } from "../models/food.js";
import type { FoodIndexService } from "../services/food_index_service.js";
import type { FoodShowService } from "../services/food_show_service.js";

interface NutritionServices {
  readonly index: FoodIndexService;
  readonly show: FoodShowService;
}

interface IndexInput {
  readonly q?: string;
  readonly category?: string;
  readonly sourceId?: string;
  readonly limit: number;
  readonly cursor?: string;
}

export class NutritionController {
  constructor(private readonly services: NutritionServices) {}

  async index(res: Response, input: IndexInput): Promise<void> {
    const result = await this.services.index.execute(
      {
        userId: authenticatedSubject(res).userId,
        limit: input.limit,
        search: input.q ?? null,
        category: input.category ?? null,
        sourceId: input.sourceId ?? null,
      },
      input.cursor,
    );
    if (!result) throw invalidField("cursor", "invalid_cursor");
    success(res, result.items, {
      pagination: { nextCursor: result.nextCursor },
    });
  }

  async show(
    res: Response,
    foodId: string,
    portion: FoodPortion | null,
  ): Promise<void> {
    const result = await this.services.show.execute(foodId, portion);
    if (result.status === "not_found") {
      throw new HttpProblem(404, "NOT_FOUND", "Not Found");
    }
    if (result.status === "unknown_measure") {
      throw invalidField("measureId", "unknown_measure");
    }
    success(res, result.food);
  }
}
