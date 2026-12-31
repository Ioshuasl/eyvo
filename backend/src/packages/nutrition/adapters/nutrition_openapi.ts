import {
  bearerSecurity,
  commonFailures,
  invalidInput,
  object,
  problemResponse,
  successResponse,
  unauthorized,
  uuid,
} from "../../../infra/http/openapi.js";
import {
  AMOUNT_DECIMAL_PLACES,
  AMOUNT_ROUNDING,
  BASE_WEIGHT_GRAMS,
  MEASURE_KINDS,
  NUTRIENT_UNITS,
} from "../models/food.js";
import {
  CATEGORY_PATTERN,
  SEARCH_MAX,
  SEARCH_MIN,
} from "../schemas/food_index_schema.js";
import {
  QUANTITY_PATTERN,
  WEIGHT_PATTERN,
} from "../schemas/food_show_schema.js";

const text = { type: "string" };
const decimal = { type: "string", pattern: "^[0-9]+(\\.[0-9]+)?$" };
const unit = { type: "string", enum: NUTRIENT_UNITS };

const source = {
  ...object({ id: uuid, name: text, version: text, reference: text }),
  description: "Where the data came from.",
};
const summary = {
  id: uuid,
  name: text,
  category: { type: "string", pattern: CATEGORY_PATTERN, nullable: true },
  externalCode: {
    ...text,
    description: "Identifies the food inside its source.",
  },
  source,
};
const proportional = {
  ...object({
    weightGrams: {
      ...decimal,
      description: "Exact total weight used in the calculation.",
    },
    measureId: { ...uuid, nullable: true },
    quantity: { ...decimal, nullable: true },
    decimalPlaces: { type: "integer", enum: [AMOUNT_DECIMAL_PLACES] },
    rounding: { type: "string", enum: [AMOUNT_ROUNDING] },
    nutrients: {
      type: "array",
      items: object({
        code: text,
        unit,
        amount: {
          ...decimal,
          nullable: true,
          description:
            "Null when the amount per 100 g is unknown. A very small amount may round to 0.",
        },
      }),
    },
  }),
  nullable: true,
  description: "Null when no weight or measure was requested.",
};
const details = object({
  ...summary,
  baseWeightGrams: { type: "string", enum: [BASE_WEIGHT_GRAMS] },
  nutrients: {
    type: "array",
    description:
      "Nutrients reported by the source, ordered by code. One that is not listed is unknown, not zero.",
    items: object({
      code: text,
      name: text,
      unit,
      amountPer100Grams: {
        ...decimal,
        nullable: true,
        description: "Null is unknown and must not be shown or added as zero.",
      },
    }),
  },
  measures: {
    type: "array",
    description:
      "Portions and household measures of this food. Empty when none has evidence.",
    items: object({
      id: uuid,
      kind: { type: "string", enum: MEASURE_KINDS },
      label: text,
      weightGrams: { ...decimal, description: "Weight of one unit." },
      evidence: { ...text, description: "What supports the weight." },
      source,
    }),
  },
  proportional,
});

const query = (name: string, schema: object, description: string) => ({
  name,
  in: "query",
  schema,
  description,
});

export const nutritionPaths = {
  "/api/v1/nutrition/foods": {
    get: {
      security: bearerSecurity,
      description:
        "Published foods of the shared catalog, ordered by normalized name and then id. The catalog is read-only and holds no personal data. Pages do not share a snapshot.",
      parameters: [
        query(
          "q",
          { type: "string", minLength: 1, maxLength: SEARCH_MAX },
          `Terms separated by spaces; the name must contain all of them, ignoring case and accents. No wildcards. At least ${SEARCH_MIN} characters must remain after normalization, which removes accents, trims and collapses repeated spaces; otherwise it is a 422.`,
        ),
        query(
          "category",
          { type: "string", pattern: CATEGORY_PATTERN },
          "Exact category code.",
        ),
        query("sourceId", uuid, "Only foods of this source version."),
        query(
          "limit",
          { type: "integer", minimum: 1, maximum: 100, default: 25 },
          "Page size.",
        ),
        query(
          "cursor",
          { type: "string", minLength: 1, maxLength: 512 },
          "Opaque, valid for 15 minutes, bound to user, limit and filters, and lost when the server restarts. An invalid cursor is a 422: start again without it.",
        ),
      ],
      responses: {
        200: successResponse(
          { type: "array", items: object(summary) },
          {
            pagination: object({
              nextCursor: { type: "string", nullable: true },
            }),
          },
        ),
        401: unauthorized,
        422: invalidInput,
        ...commonFailures,
      },
    },
  },
  "/api/v1/nutrition/foods/{foodId}": {
    get: {
      security: bearerSecurity,
      description: `Details of a published food, with amounts per ${BASE_WEIGHT_GRAMS} g. Send either weightGrams or measureId to also receive proportional amounts, computed exactly and rounded once to ${AMOUNT_DECIMAL_PLACES} decimal places, ties up. It is arithmetic on catalog data, not a dietary or insulin recommendation.`,
      parameters: [
        { name: "foodId", in: "path", required: true, schema: uuid },
        query(
          "weightGrams",
          { type: "string", pattern: WEIGHT_PATTERN },
          "Positive weight in grams. Exclusive with measureId and quantity.",
        ),
        query(
          "measureId",
          uuid,
          "A measure of this food. Any other identifier is a 422.",
        ),
        query(
          "quantity",
          { type: "string", pattern: QUANTITY_PATTERN, default: "1" },
          "Positive multiplier of the measure. Requires measureId.",
        ),
      ],
      responses: {
        200: successResponse(details),
        401: unauthorized,
        404: problemResponse(
          404,
          "NOT_FOUND",
          "Food that does not exist or is not published",
        ),
        422: invalidInput,
        ...commonFailures,
      },
    },
  },
};
