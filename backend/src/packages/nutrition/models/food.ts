import {
  type Decimal,
  formatDecimal,
  multiply,
  parseDecimal,
  roundHalfUp,
} from "./decimal.js";

// The CHECK constraints of the nutrition tables repeat these values.
export const NUTRIENT_UNITS = ["kcal", "kJ", "g", "mg", "ug"] as const;
export const MEASURE_KINDS = ["portion", "household"] as const;

export const BASE_WEIGHT_GRAMS = "100";
export const AMOUNT_DECIMAL_PLACES = 4;
export const AMOUNT_ROUNDING = "half_up";

export type NutrientUnit = (typeof NUTRIENT_UNITS)[number];
export type MeasureKind = (typeof MEASURE_KINDS)[number];

export interface NutritionSourceReference {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly reference: string;
}

export interface FoodSummary {
  readonly id: string;
  readonly name: string;
  readonly category: string | null;
  /** Identifies the food inside its source. */
  readonly externalCode: string;
  readonly source: NutritionSourceReference;
}

export interface FoodNutrientAmount {
  readonly code: string;
  readonly name: string;
  readonly unit: NutrientUnit;
  /** Canonical decimal text. Null is unknown, never zero. */
  readonly amountPer100Grams: string | null;
}

export interface FoodMeasureWeight {
  readonly id: string;
  readonly kind: MeasureKind;
  readonly label: string;
  /** Canonical decimal text of one unit of the measure. */
  readonly weightGrams: string;
  readonly evidence: string;
  readonly source: NutritionSourceReference;
}

export interface FoodDetails extends FoodSummary {
  readonly nutrients: readonly FoodNutrientAmount[];
  readonly measures: readonly FoodMeasureWeight[];
}

/** Either a weight or a number of units of a measure, never both. */
export type FoodPortion =
  | { readonly kind: "weight"; readonly weightGrams: string }
  | {
      readonly kind: "measure";
      readonly measureId: string;
      readonly quantity: string;
    };

/** Same normalization as the CHECK constraint of nutrition_foods.search_name. */
export function normalizeSearch(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function proportionalAmount(amountPer100Grams: string, weight: Decimal) {
  const product = multiply(parseDecimal(amountPer100Grams), weight);
  // Two more decimal places divide by the base of 100 g without any loss.
  return formatDecimal(
    roundHalfUp(
      { units: product.units, scale: product.scale + 2 },
      AMOUNT_DECIMAL_PLACES,
    ),
  );
}

/**
 * Amounts of a portion, rounded only once, at the end. Returns null when the
 * measure does not belong to the food.
 */
export function proportionalFood(food: FoodDetails, portion: FoodPortion) {
  let weight: Decimal;
  if (portion.kind === "weight") {
    weight = parseDecimal(portion.weightGrams);
  } else {
    const measure = food.measures.find(({ id }) => id === portion.measureId);
    if (!measure) return null;
    weight = multiply(
      parseDecimal(measure.weightGrams),
      parseDecimal(portion.quantity),
    );
  }
  return {
    weightGrams: formatDecimal(weight),
    measureId: portion.kind === "measure" ? portion.measureId : null,
    quantity: portion.kind === "measure" ? portion.quantity : null,
    decimalPlaces: AMOUNT_DECIMAL_PLACES,
    rounding: AMOUNT_ROUNDING,
    nutrients: food.nutrients.map(({ code, unit, amountPer100Grams }) => ({
      code,
      unit,
      amount:
        amountPer100Grams === null
          ? null
          : proportionalAmount(amountPer100Grams, weight),
    })),
  };
}
