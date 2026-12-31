import { canonicalDecimal } from "../models/decimal.js";
import type {
  FoodDetails,
  MeasureKind,
  NutrientUnit,
  NutritionSourceReference,
} from "../models/food.js";

const sourceSelection = {
  select: { id: true, name: true, version: true, reference: true },
} as const;

export const foodSelection = {
  id: true,
  name: true,
  category: true,
  externalCode: true,
  source: sourceSelection,
  nutrients: {
    select: {
      amountPer100Grams: true,
      nutrient: { select: { code: true, name: true, unit: true } },
    },
    orderBy: { nutrient: { code: "asc" } },
  },
  measures: {
    select: {
      id: true,
      kind: true,
      label: true,
      weightGrams: true,
      evidence: true,
      source: sourceSelection,
    },
    // Unique per food, so no tiebreaker is needed.
    orderBy: { label: "asc" },
  },
} as const;

interface DecimalColumn {
  toFixed(): string;
}

interface FoodRow {
  readonly id: string;
  readonly name: string;
  readonly category: string | null;
  readonly externalCode: string;
  readonly source: NutritionSourceReference;
  readonly nutrients: readonly {
    readonly amountPer100Grams: DecimalColumn | null;
    readonly nutrient: {
      readonly code: string;
      readonly name: string;
      readonly unit: string;
    };
  }[];
  readonly measures: readonly {
    readonly id: string;
    readonly kind: string;
    readonly label: string;
    readonly weightGrams: DecimalColumn;
    readonly evidence: string;
    readonly source: NutritionSourceReference;
  }[];
}

export function toFoodDetails(row: FoodRow): FoodDetails {
  // CHECK constraints limit unit and kind to the declared values.
  return {
    ...row,
    nutrients: row.nutrients.map(({ nutrient, amountPer100Grams }) => ({
      code: nutrient.code,
      name: nutrient.name,
      unit: nutrient.unit as NutrientUnit,
      amountPer100Grams:
        amountPer100Grams && canonicalDecimal(amountPer100Grams.toFixed()),
    })),
    measures: row.measures.map((measure) => ({
      ...measure,
      kind: measure.kind as MeasureKind,
      weightGrams: canonicalDecimal(measure.weightGrams.toFixed()),
    })),
  };
}
