import { z } from "zod";
import { canonicalDecimal } from "../models/decimal.js";
import type { FoodPortion } from "../models/food.js";

// Technical bounds, not dietary limits.
export const WEIGHT_PATTERN = "^(0|[1-9][0-9]{0,4})(\\.[0-9]{1,3})?$";
export const QUANTITY_PATTERN = "^(0|[1-9][0-9]{0,3})(\\.[0-9]{1,3})?$";

const positiveDecimal = (pattern: string) =>
  z
    .string()
    .regex(new RegExp(pattern))
    .transform(canonicalDecimal)
    .refine((value) => value !== "0", { message: "Must be positive" });

const identifier = z.uuid().transform((value) => value.toLowerCase());

export const foodShowParamsSchema = z.strictObject({ foodId: identifier });

/** Without parameters there is no portion, only the amounts per 100 g. */
export const foodShowSchema = z
  .strictObject({
    weightGrams: positiveDecimal(WEIGHT_PATTERN).optional(),
    measureId: identifier.optional(),
    quantity: positiveDecimal(QUANTITY_PATTERN).optional(),
  })
  .refine(({ weightGrams, measureId }) => !weightGrams || !measureId, {
    path: ["measureId"],
    message: "Exclusive with weightGrams",
  })
  .refine(({ measureId, quantity }) => !quantity || measureId, {
    path: ["quantity"],
    message: "Requires measureId",
  })
  .transform(({ weightGrams, measureId, quantity }): FoodPortion | null => {
    if (weightGrams) return { kind: "weight", weightGrams };
    if (measureId) {
      return { kind: "measure", measureId, quantity: quantity ?? "1" };
    }
    return null;
  });
