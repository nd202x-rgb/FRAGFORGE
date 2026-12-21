import "server-only";

import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { getDb } from "../db";
import { activeReservedQuantitySql, releaseExpiredStockReservations } from "./stock";
import {
  computeSellingPrice,
  type PriceCalculationInput,
  type PriceCalculationResult,
} from "./pricing-core";

const pricingRuleSchema = z.object({
  productId: z.number().int().positive().nullable().optional(),
  name: z.string().max(120).default(""),
  priority: z.number().int().default(0),
  profitType: z.enum(["percentage", "fixed", "custom"]),
  profitPercentageBp: z.number().int().min(0).nullable().optional(),
  fixedProfitMinor: z.number().int().min(0).nullable().optional(),
  customPriceMinor: z.number().int().min(0).nullable().optional(),
  minimumProfitMinor: z.number().int().min(0).default(0),
  roundingIncrementMinor: z.number().int().min(1).default(1),
  roundingMode: z.enum(["none", "nearest", "up", "down"]).default("nearest"),
  targetCurrency: z.string().regex(/^[A-Z]{3}$/),
  active: z.boolean().default(true),
}).superRefine((rule, ctx) => {
  if (rule.profitType === "percentage" && rule.profitPercentageBp == null) {
    ctx.addIssue({ code: "custom", path: ["profitPercentageBp"], message: "profitPercentageBp is required for percentage pricing" });
  }
  if (rule.profitType === "fixed" && rule.fixedProfitMinor == null) {
    ctx.addIssue({ code: "custom", path: ["fixedProfitMinor"], message: "fixedProfitMinor is required for fixed-profit pricing" });
  }
  if (rule.profitType === "custom" && rule.customPriceMinor == null) {
    ctx.addIssue({ code: "custom", path: ["customPriceMinor"], message: "customPriceMinor is required for custom pricing" });
  }
});

export type PricingRuleInput = z.input<typeof pricingRuleSchema>;

interface SupplyRow {
  id: number;
  supplier_id: number;
  supplier_product_url: string;
  cost_minor: number;
  shipping_cost_minor: number;
  other_cost_minor: number;
  cost_currency: string;
  availability_state: string;
  stock_quantity: number | null;
  delivery_min_days: number | null;
  delivery_max_days: number | null;
}

interface RuleRow {
  id: number;
  profit_type: "percentage" | "fixed" | "custom";
  profit_percentage_bp: number | null;
  fixed_profit_minor: number | null;
  custom_price_minor: number | null;
  minimum_profit_minor: number;
  rounding_increment_minor: number;
  rounding_mode: "none" | "nearest" | "up" | "down";
  target_currency: string;
}

export interface StoredPriceCalculation extends PriceCalculationResult {
  productId: number;
  variantId: number | null;
  supplyId: number;
  pricingRuleId: number;
  snapshotId: number;
}

const supplyColumns = `s.id, s.supplier_id, s.supplier_product_url, s.cost_minor, s.shipping_cost_minor, s.other_cost_minor, s.cost_currency,
       s.availability_state,
       s.stock_quantity - COALESCE((${activeReservedQuantitySql("s.id")}), 0) AS stock_quantity,
       s.delivery_min_days, s.delivery_max_days`;

/**
 * Exact-variant-first private supply selection shared by pricing, cart truth,
 * checkout and delivery evidence. If an exact row exists for a selected
 * variant, generic parent economics must not silently replace it unless that
 * exact row is itself verified: an unverified exact draft means the SKU facts
 * are unknown, not that parent costs are authoritative.
 */
export function selectSupplyForProduct(
  db: DatabaseSync,
  productId: number,
  variantId: number | null,
): SupplyRow | undefined {
  // Expired unpaid holds never deny inventory to legitimate buyers. The update
  // is intentionally idempotent and also participates in caller transactions.
  releaseExpiredStockReservations(db);
  if (variantId !== null) {
    const exactCount = db
      .prepare(
        `SELECT COUNT(*) AS count FROM shop_product_supply s
         JOIN shop_suppliers supplier ON supplier.id = s.supplier_id AND supplier.is_active = 1
         WHERE s.product_id = ? AND s.variant_id = ?`,
      )
      .get(productId, variantId) as { count: number };
    if (Number(exactCount.count) > 0) {
      return db
        .prepare(
          `SELECT ${supplyColumns}
           FROM shop_product_supply s
           JOIN shop_suppliers supplier ON supplier.id = s.supplier_id AND supplier.is_active = 1
           WHERE s.product_id = ? AND s.variant_id = ? AND s.verified_at IS NOT NULL
           ORDER BY s.id DESC LIMIT 1`,
        )
        .get(productId, variantId) as SupplyRow | undefined;
    }
  }
  return db
    .prepare(
      `SELECT ${supplyColumns}
       FROM shop_product_supply s
       JOIN shop_suppliers supplier ON supplier.id = s.supplier_id AND supplier.is_active = 1
       WHERE s.product_id = ? AND s.variant_id IS NULL AND s.verified_at IS NOT NULL
       ORDER BY s.id DESC LIMIT 1`,
    )
    .get(productId) as SupplyRow | undefined;
}

function supplyForProduct(
  db: DatabaseSync,
  productId: number,
  variantId: number | null,
  destinationCountryCode?: string,
): SupplyRow {
  const row = selectSupplyForProduct(db, productId, variantId);
  if (!row) {
    if (variantId !== null) {
      throw new Error(`No verified supplier cost record exists for exact product ${productId} variant ${variantId}`);
    }
    throw new Error(`No verified supplier cost record exists for product ${productId}`);
  }
  if (destinationCountryCode) {
    const destination = db
      .prepare(
        `SELECT shipping_cost_minor, currency FROM shop_product_supply_destinations
         WHERE supply_id = ? AND country_code = ? AND verified_at IS NOT NULL`,
      )
      .get(row.id, destinationCountryCode) as
      | { shipping_cost_minor: number | null; currency: string | null }
      | undefined;
    if (!destination) {
      throw new Error(`Supplier shipping to ${destinationCountryCode} has not been verified for product ${productId}`);
    }
    if (!destination.currency || destination.currency !== row.cost_currency) {
      throw new Error("Supplier destination shipping currency is missing or differs from supplier cost currency");
    }
    if (destination.shipping_cost_minor === null) {
      throw new Error(`Supplier shipping cost to ${destinationCountryCode} is not verified for product ${productId}; checkout pricing cannot inherit the base delivery cost`);
    }
    row.shipping_cost_minor = destination.shipping_cost_minor;
  }
  return row;
}



/** The single canonical customer selling currency, or null before pricing is configured. */
export function activeSellingCurrency(db: DatabaseSync = getDb()): string | null {
  const rows = db
    .prepare("SELECT DISTINCT target_currency AS currency FROM shop_pricing_rules WHERE active = 1")
    .all() as Array<{ currency: string }>;
  const currencies = [...new Set(rows.map((row) => row.currency))];
  if (currencies.length > 1) {
    throw new Error("Active pricing rules must use one selling currency; deactivate conflicting rules before using the cart/catalogue");
  }
  return currencies[0] ?? null;
}

/** Public catalog sorting and carts require one coherent active selling currency. */
export function assertSingleActiveSellingCurrency(db: DatabaseSync, candidateCurrency?: string, excludeRuleId?: number): void {
  const rows = db
    .prepare(
      `SELECT DISTINCT target_currency AS currency FROM shop_pricing_rules
       WHERE active = 1 AND (? IS NULL OR id != ?)`,
    )
    .all(excludeRuleId ?? null, excludeRuleId ?? null) as Array<{ currency: string }>;
  const currencies = new Set(rows.map((row) => row.currency));
  if (candidateCurrency) currencies.add(candidateCurrency);
  if (currencies.size > 1) {
    throw new Error("Active pricing rules must use one selling currency; deactivate conflicting rules before changing currencies");
  }
}

function pricingRuleForProduct(db: DatabaseSync, productId: number): RuleRow {
  const row = db
    .prepare(
      `SELECT id, profit_type, profit_percentage_bp, fixed_profit_minor, custom_price_minor,
              minimum_profit_minor, rounding_increment_minor, rounding_mode, target_currency
       FROM shop_pricing_rules
       WHERE active = 1 AND (product_id = ? OR product_id IS NULL)
       ORDER BY CASE WHEN product_id = ? THEN 0 ELSE 1 END, priority DESC, id DESC
       LIMIT 1`,
    )
    .get(productId, productId) as RuleRow | undefined;
  if (!row) throw new Error(`No active pricing rule exists for product ${productId}`);
  // Legacy/admin-edited databases must fail closed rather than mixing numerical
  // minor units from different currencies in public sorting or cart arithmetic.
  assertSingleActiveSellingCurrency(db);
  return row;
}

export function latestFxRate(db: DatabaseSync, sourceCurrency: string, targetCurrency: string): string {
  if (sourceCurrency === targetCurrency) return "1";
  const row = db
    .prepare(
      `SELECT rate FROM shop_fx_rates
       WHERE base_currency = ? AND target_currency = ? AND active = 1
       ORDER BY fetched_at DESC, id DESC LIMIT 1`,
    )
    .get(sourceCurrency, targetCurrency) as { rate: string } | undefined;
  if (!row) throw new Error(`Missing active FX rate ${sourceCurrency}/${targetCurrency}`);
  return row.rate;
}

export function createPricingRule(
  input: PricingRuleInput,
  actorUserId: number | null,
  db: DatabaseSync = getDb(),
): number {
  const parsed = pricingRuleSchema.parse(input);
  if (parsed.active) assertSingleActiveSellingCurrency(db, parsed.targetCurrency);
  const result = db
    .prepare(
      `INSERT INTO shop_pricing_rules (
        product_id, name, priority, profit_type, profit_percentage_bp, fixed_profit_minor,
        custom_price_minor, minimum_profit_minor, rounding_increment_minor, rounding_mode,
        target_currency, active, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      parsed.productId ?? null,
      parsed.name,
      parsed.priority,
      parsed.profitType,
      parsed.profitPercentageBp ?? null,
      parsed.fixedProfitMinor ?? null,
      parsed.customPriceMinor ?? null,
      parsed.minimumProfitMinor,
      parsed.roundingIncrementMinor,
      parsed.roundingMode,
      parsed.targetCurrency,
      parsed.active ? 1 : 0,
      actorUserId,
    );
  const ruleId = Number(result.lastInsertRowid);
  // Rule creation changes canonical public economics. Refresh audit snapshots;
  // live public reads independently recalculate so no stale snapshot can be served.
  refreshCanonicalPriceSnapshots({
    productIds: parsed.productId ? [parsed.productId] : undefined,
    actorUserId,
    db,
  });
  return ruleId;
}

export function calculateProductPrice(options: {
  productId: number;
  variantId?: number | null;
  actorUserId?: number | null;
  destinationCountryCode?: string;
  persistSnapshot?: boolean;
  db?: DatabaseSync;
}): StoredPriceCalculation {
  const db = options.db ?? getDb();
  const variantId = options.variantId ?? null;
  const supply = supplyForProduct(db, options.productId, variantId, options.destinationCountryCode);
  const rule = pricingRuleForProduct(db, options.productId);
  const fxRate = latestFxRate(db, supply.cost_currency, rule.target_currency);

  const calculationInput: PriceCalculationInput = {
    supplierCostMinor: supply.cost_minor,
    supplierShippingMinor: supply.shipping_cost_minor,
    otherCostMinor: supply.other_cost_minor,
    sourceCurrency: supply.cost_currency,
    targetCurrency: rule.target_currency,
    fxRate,
    profitType: rule.profit_type,
    profitPercentageBp: rule.profit_percentage_bp ?? undefined,
    fixedProfitMinor: rule.fixed_profit_minor ?? undefined,
    customSellingPriceMinor: rule.custom_price_minor ?? undefined,
    minimumProfitMinor: rule.minimum_profit_minor,
    roundingIncrementMinor: rule.rounding_increment_minor,
    roundingMode: rule.rounding_mode,
  };
  const result = computeSellingPrice(calculationInput);

  // A customer-selected destination may use private destination-specific
  // supplier shipping facts. That calculation is operational checkout input,
  // never a canonical global catalogue price. Persisting it would contaminate
  // the immutable public-price stream and let one customer change prices for
  // everyone, so destination calculations are intentionally not snapshotted.
  const persistSnapshot = options.persistSnapshot !== false && !options.destinationCountryCode;
  let snapshotId = 0;
  if (persistSnapshot) {
    const inserted = db
      .prepare(
        `INSERT INTO shop_price_calculation_snapshots (
          product_id, variant_id, supply_id, pricing_rule_id, supplier_cost_minor,
          supplier_shipping_minor, other_cost_minor, cost_currency, target_currency, fx_rate,
          total_cost_minor, selling_price_minor, profit_minor, margin_bp, inputs_json, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        options.productId,
        variantId,
        supply.id,
        rule.id,
        result.supplierCostMinor,
        result.supplierShippingMinor,
        result.otherCostMinor,
        result.sourceCurrency,
        result.targetCurrency,
        result.fxRate,
        result.totalCostMinor,
        result.sellingPriceMinor,
        result.profitMinor,
        result.marginBp,
        JSON.stringify(calculationInput),
        options.actorUserId ?? null,
      );
    snapshotId = Number(inserted.lastInsertRowid);
  }

  return {
    ...result,
    productId: options.productId,
    variantId,
    supplyId: supply.id,
    pricingRuleId: rule.id,
    snapshotId,
  };
}

export function latestPublicPrice(
  productId: number,
  variantId: number | null,
  db: DatabaseSync = getDb(),
): { amountMinor: number; currency: string } | null {
  // Public prices are canonical, destination-neutral and current. Calculating
  // live here prevents supplier-cost, pricing-rule or FX edits from leaving a
  // stale customer-facing price merely because an audit snapshot is immutable.
  // Snapshots remain private audit/history records; they are never a cache whose
  // destination-specific checkout calculation can overwrite global catalogue pricing.
  try {
    const current = calculateProductPrice({ productId, variantId, persistSnapshot: false, db });
    return { amountMinor: current.sellingPriceMinor, currency: current.targetCurrency };
  } catch {
    return null;
  }
}

/** Refresh private canonical audit snapshots after cost/rule/FX mutations, best-effort per product. */
export function refreshCanonicalPriceSnapshots(options: {
  productIds?: number[];
  actorUserId?: number | null;
  db?: DatabaseSync;
}): { refreshed: number; failures: string[] } {
  const db = options.db ?? getDb();
  const productIds = options.productIds ?? (db
    .prepare("SELECT id FROM shop_products WHERE status IN ('approved','published') ORDER BY id ASC")
    .all() as Array<{ id: number }>).map((row) => row.id);
  let refreshed = 0;
  const failures: string[] = [];
  for (const productId of [...new Set(productIds)]) {
    try {
      calculateProductPrice({ productId, actorUserId: options.actorUserId ?? null, persistSnapshot: true, db });
      refreshed += 1;
    } catch (error) {
      failures.push(`product ${productId}: ${error instanceof Error ? error.message : "pricing failed"}`);
    }
  }
  return { refreshed, failures };
}
