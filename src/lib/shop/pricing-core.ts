/**
 * Pure integer-minor-unit pricing arithmetic. Monetary inputs/outputs are
 * integer minor units; foreign exchange is represented as an exact decimal
 * rational string (target units per one source unit), never a float.
 */
export type ProfitType = "percentage" | "fixed" | "custom";
export type RoundingMode = "none" | "nearest" | "up" | "down";

export interface PriceCalculationInput {
  supplierCostMinor: number;
  supplierShippingMinor: number;
  otherCostMinor: number;
  sourceCurrency: string;
  targetCurrency: string;
  /** Target currency units per one source currency unit. Defaults to 1. */
  fxRate?: string;
  profitType: ProfitType;
  profitPercentageBp?: number;
  fixedProfitMinor?: number;
  customSellingPriceMinor?: number;
  minimumProfitMinor?: number;
  roundingIncrementMinor?: number;
  roundingMode?: RoundingMode;
}

export interface PriceCalculationResult {
  sourceCurrency: string;
  targetCurrency: string;
  fxRate: string;
  supplierCostMinor: number;
  supplierShippingMinor: number;
  otherCostMinor: number;
  totalCostSourceMinor: number;
  totalCostMinor: number;
  unroundedSellingPriceMinor: number;
  sellingPriceMinor: number;
  profitMinor: number;
  marginBp: number;
}

function assertNonNegativeInteger(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${name} must be a non-negative integer minor-unit amount`);
  }
}

const BIGINT_ZERO = BigInt(0);
const BIGINT_ONE = BigInt(1);
const BIGINT_TWO = BigInt(2);
const BIGINT_TEN = BigInt(10);
const BIGINT_TEN_THOUSAND = BigInt(10000);

function parsePositiveDecimal(value: string): { numerator: bigint; denominator: bigint } {
  if (!/^\d+(?:\.\d+)?$/.test(value)) {
    throw new Error("fxRate must be a positive decimal string");
  }
  const [whole, fraction = ""] = value.split(".");
  const denominator = BIGINT_TEN ** BigInt(fraction.length);
  const numerator = BigInt(whole + fraction);
  if (numerator <= BIGINT_ZERO) throw new Error("fxRate must be greater than zero");
  return { numerator, denominator };
}

function divRoundHalfUp(numerator: bigint, denominator: bigint): bigint {
  return (numerator * BIGINT_TWO + denominator) / (denominator * BIGINT_TWO);
}

function divCeil(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator - BIGINT_ONE) / denominator;
}

export function convertMinorAmount(amountMinor: number, rate: string): number {
  assertNonNegativeInteger(amountMinor, "amountMinor");
  const { numerator, denominator } = parsePositiveDecimal(rate);
  const converted = divRoundHalfUp(BigInt(amountMinor) * numerator, denominator);
  if (converted > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("converted amount is too large");
  return Number(converted);
}

function applyRounding(amount: number, increment: number, mode: RoundingMode): number {
  if (mode === "none" || increment === 1) return amount;
  const quotient = Math.floor(amount / increment);
  const lower = quotient * increment;
  const remainder = amount - lower;
  if (mode === "down") return lower;
  if (mode === "up") return remainder === 0 ? amount : lower + increment;
  return remainder * 2 >= increment ? lower + increment : lower;
}

export function computeSellingPrice(input: PriceCalculationInput): PriceCalculationResult {
  assertNonNegativeInteger(input.supplierCostMinor, "supplierCostMinor");
  assertNonNegativeInteger(input.supplierShippingMinor, "supplierShippingMinor");
  assertNonNegativeInteger(input.otherCostMinor, "otherCostMinor");
  const minimumProfitMinor = input.minimumProfitMinor ?? 0;
  assertNonNegativeInteger(minimumProfitMinor, "minimumProfitMinor");
  const roundingIncrementMinor = input.roundingIncrementMinor ?? 1;
  if (!Number.isSafeInteger(roundingIncrementMinor) || roundingIncrementMinor < 1) {
    throw new Error("roundingIncrementMinor must be a positive integer");
  }
  const roundingMode = input.roundingMode ?? "nearest";
  const fxRate = input.sourceCurrency === input.targetCurrency ? "1" : (input.fxRate ?? "");
  if (!fxRate) throw new Error(`Missing FX rate from ${input.sourceCurrency} to ${input.targetCurrency}`);

  const totalCostSourceMinor =
    input.supplierCostMinor + input.supplierShippingMinor + input.otherCostMinor;
  const totalCostMinor = convertMinorAmount(totalCostSourceMinor, fxRate);

  let desiredProfitMinor: number;
  let sellingBeforeMinimum: number;
  if (input.profitType === "percentage") {
    const bp = input.profitPercentageBp;
    if (!Number.isSafeInteger(bp) || bp === undefined || bp < 0) {
      throw new Error("profitPercentageBp must be a non-negative integer for percentage pricing");
    }
    desiredProfitMinor = Number(
      divCeil(BigInt(totalCostMinor) * BigInt(bp), BIGINT_TEN_THOUSAND),
    );
    sellingBeforeMinimum = totalCostMinor + desiredProfitMinor;
  } else if (input.profitType === "fixed") {
    const fixed = input.fixedProfitMinor;
    assertNonNegativeInteger(fixed ?? -1, "fixedProfitMinor");
    desiredProfitMinor = fixed as number;
    sellingBeforeMinimum = totalCostMinor + desiredProfitMinor;
  } else if (input.profitType === "custom") {
    const custom = input.customSellingPriceMinor;
    assertNonNegativeInteger(custom ?? -1, "customSellingPriceMinor");
    sellingBeforeMinimum = custom as number;
    desiredProfitMinor = Math.max(0, sellingBeforeMinimum - totalCostMinor);
  } else {
    throw new Error(`Unsupported profit type: ${input.profitType}`);
  }

  const minimumSelling = totalCostMinor + minimumProfitMinor;
  const unroundedSellingPriceMinor = Math.max(sellingBeforeMinimum, minimumSelling);
  let sellingPriceMinor = applyRounding(unroundedSellingPriceMinor, roundingIncrementMinor, roundingMode);

  // Down/nearest rounding may never violate the configured minimum profit.
  if (sellingPriceMinor < minimumSelling) {
    sellingPriceMinor = applyRounding(minimumSelling, roundingIncrementMinor, "up");
  }

  const profitMinor = sellingPriceMinor - totalCostMinor;
  const marginBp = sellingPriceMinor === 0
    ? 0
    : Number((BigInt(profitMinor) * BIGINT_TEN_THOUSAND) / BigInt(sellingPriceMinor));

  return {
    sourceCurrency: input.sourceCurrency,
    targetCurrency: input.targetCurrency,
    fxRate,
    supplierCostMinor: input.supplierCostMinor,
    supplierShippingMinor: input.supplierShippingMinor,
    otherCostMinor: input.otherCostMinor,
    totalCostSourceMinor,
    totalCostMinor,
    unroundedSellingPriceMinor,
    sellingPriceMinor,
    profitMinor,
    marginBp,
  };
}
