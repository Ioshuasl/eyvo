/** Exact non-negative decimal: units / 10^scale. Never a floating point number. */
export interface Decimal {
  readonly units: bigint;
  readonly scale: number;
}

/** Expects plain decimal text, already validated: digits and an optional point. */
export function parseDecimal(text: string): Decimal {
  const [integer = "", fraction = ""] = text.split(".");
  return { units: BigInt(integer + fraction), scale: fraction.length };
}

export function multiply(left: Decimal, right: Decimal): Decimal {
  return { units: left.units * right.units, scale: left.scale + right.scale };
}

/** Rounds to at most `places` decimals; a tie goes up. */
export function roundHalfUp(value: Decimal, places: number): Decimal {
  const excess = value.scale - places;
  if (excess <= 0) return value;
  const divisor = 10n ** BigInt(excess);
  return { units: (value.units + divisor / 2n) / divisor, scale: places };
}

/** Canonical text, without insignificant zeros. */
export function formatDecimal({ units, scale }: Decimal): string {
  const digits = units.toString().padStart(scale + 1, "0");
  if (scale === 0) return digits;
  const point = digits.length - scale;
  return `${digits.slice(0, point)}.${digits.slice(point)}`.replace(
    /\.?0+$/,
    "",
  );
}

export function canonicalDecimal(text: string): string {
  return formatDecimal(parseDecimal(text));
}
