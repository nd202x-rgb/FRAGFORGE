import "server-only";

import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { isAdminUser, type AuthUser } from "../auth";
import { getDb } from "../db";
import { auditAdminAction } from "./admin";
import { refreshCanonicalPriceSnapshots } from "./pricing";

function assertAdmin(actor: AuthUser): void {
  if (!isAdminUser(actor)) throw new Error("Administrator access required");
}

const httpsUrlSchema = z
  .string()
  .url()
  .max(2048)
  .refine((value) => new URL(value).protocol === "https:", "HTTPS URL required");

const supplierSchema = z.object({
  name: z.string().min(2).max(160),
  supplierType: z.enum(["manual", "aliexpress", "other"]).default("manual"),
  url: httpsUrlSchema.nullable().optional(),
  notes: z.string().max(4000).default(""),
  isActive: z.boolean().default(true),
});

export interface AdminSupplierRecord {
  id: number;
  name: string;
  supplierType: "manual" | "aliexpress" | "other";
  url: string | null;
  notes: string;
  isActive: boolean;
  productCount: number;
  supplyRecordCount: number;
  createdAt: string;
  updatedAt: string;
}

interface SupplierRow {
  id: number;
  name: string;
  supplier_type: "manual" | "aliexpress" | "other";
  url: string | null;
  notes: string;
  is_active: number;
  product_count: number;
  supply_record_count: number;
  created_at: string;
  updated_at: string;
}

function supplierDTO(row: SupplierRow): AdminSupplierRecord {
  return {
    id: row.id,
    name: row.name,
    supplierType: row.supplier_type,
    url: row.url,
    notes: row.notes,
    isActive: row.is_active === 1,
    productCount: row.product_count,
    supplyRecordCount: row.supply_record_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listSuppliers(actor: AuthUser, db: DatabaseSync = getDb()): AdminSupplierRecord[] {
  assertAdmin(actor);
  const rows = db
    .prepare(
      `SELECT s.id, s.name, s.supplier_type, s.url, s.notes, s.is_active, s.created_at, s.updated_at,
              COUNT(DISTINCT sp.product_id) AS product_count,
              COUNT(sp.id) AS supply_record_count
       FROM shop_suppliers s
       LEFT JOIN shop_product_supply sp ON sp.supplier_id = s.id
       GROUP BY s.id
       ORDER BY s.updated_at DESC, s.id DESC`,
    )
    .all() as unknown as SupplierRow[];
  return rows.map(supplierDTO);
}

export function createSupplier(
  input: unknown,
  actor: AuthUser,
  db: DatabaseSync = getDb(),
): AdminSupplierRecord {
  assertAdmin(actor);
  const parsed = supplierSchema.parse(input);
  const result = db
    .prepare(
      `INSERT INTO shop_suppliers (name, supplier_type, url, notes, is_active, created_by)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(parsed.name, parsed.supplierType, parsed.url ?? null, parsed.notes, parsed.isActive ? 1 : 0, actor.id);
  const id = Number(result.lastInsertRowid);
  auditAdminAction({ actor, action: "supplier_created", entityType: "shop_supplier", entityId: id, db });
  const supplier = listSuppliers(actor, db).find((entry) => entry.id === id);
  if (!supplier) throw new Error("Supplier creation failed");
  return supplier;
}

export function updateSupplier(
  supplierId: number,
  input: unknown,
  actor: AuthUser,
  db: DatabaseSync = getDb(),
): AdminSupplierRecord {
  assertAdmin(actor);
  const parsed = supplierSchema.parse(input);
  const affectedProducts = db
    .prepare("SELECT DISTINCT product_id AS productId FROM shop_product_supply WHERE supplier_id = ?")
    .all(supplierId) as Array<{ productId: number }>;

  db.exec("BEGIN IMMEDIATE");
  try {
    const result = db
      .prepare(
        `UPDATE shop_suppliers
         SET name = ?, supplier_type = ?, url = ?, notes = ?, is_active = ?, updated_at = datetime('now')
         WHERE id = ?`,
      )
      .run(parsed.name, parsed.supplierType, parsed.url ?? null, parsed.notes, parsed.isActive ? 1 : 0, supplierId);
    if (Number(result.changes) === 0) throw new Error("Supplier not found");

    // Deactivation is an operational safety control, not a cosmetic label. If
    // a published product has no remaining active verified supplier alternative,
    // remove it from the public catalogue rather than letting customers rely on
    // a supplier the administrator explicitly disabled. Reactivation does not
    // silently republish; the owner must review and publish again.
    if (!parsed.isActive) {
      const alternativeStmt = db.prepare(
        `SELECT COUNT(*) AS count FROM shop_product_supply s
         JOIN shop_suppliers supplier ON supplier.id = s.supplier_id AND supplier.is_active = 1
         WHERE s.product_id = ? AND s.verified_at IS NOT NULL`,
      );
      const unpublished: number[] = [];
      for (const affected of affectedProducts) {
        const alternatives = alternativeStmt.get(affected.productId) as { count: number };
        if (Number(alternatives.count) === 0) {
          const update = db
            .prepare("UPDATE shop_products SET status = 'unpublished', updated_by = ?, updated_at = datetime('now') WHERE id = ? AND status = 'published'")
            .run(actor.id, affected.productId);
          if (Number(update.changes) > 0) {
            unpublished.push(affected.productId);
            auditAdminAction({
              actor,
              action: "product_auto_unpublished_supplier_inactive",
              entityType: "shop_product",
              entityId: affected.productId,
              details: { supplierId },
              db,
            });
          }
        }
      }
      auditAdminAction({
        actor,
        action: "supplier_deactivated_products_revalidated",
        entityType: "shop_supplier",
        entityId: supplierId,
        details: { affectedProducts: affectedProducts.length, unpublishedProducts: unpublished },
        db,
      });
    }

    auditAdminAction({ actor, action: "supplier_updated", entityType: "shop_supplier", entityId: supplierId, db });
    refreshCanonicalPriceSnapshots({
      productIds: affectedProducts.map((row) => row.productId),
      actorUserId: actor.id,
      db,
    });
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  const supplier = listSuppliers(actor, db).find((entry) => entry.id === supplierId);
  if (!supplier) throw new Error("Supplier not found after update");
  return supplier;
}

const supplyUpdateSchema = z.object({
  supplierProductUrl: httpsUrlSchema,
  supplierItemId: z.string().max(120).nullable().optional(),
  costMinor: z.number().int().min(0),
  shippingCostMinor: z.number().int().min(0),
  otherCostMinor: z.number().int().min(0).default(0),
  costCurrency: z.string().regex(/^[A-Z]{3}$/),
  availabilityState: z.enum(["unknown", "available", "low_stock", "out_of_stock", "discontinued"]),
  stockQuantity: z.number().int().min(0).nullable().optional(),
  shipsTo: z.array(z.string().regex(/^[A-Z]{2}$/)).max(250).default([]),
  deliveryMinDays: z.number().int().min(0).nullable().optional(),
  deliveryMaxDays: z.number().int().min(0).nullable().optional(),
  verificationNotes: z.string().min(3).max(4000),
  markVerified: z.boolean().default(true),
});

/** PRIVATE admin-only supply record projection. Never expose through public APIs. */
export interface AdminSupplyRecord {
  id: number;
  productId: number;
  productTitle: string;
  productStatus: string;
  variantId: number | null;
  supplierId: number;
  supplierName: string;
  supplierProductUrl: string;
  supplierItemId: string | null;
  costMinor: number;
  shippingCostMinor: number;
  otherCostMinor: number;
  costCurrency: string;
  availabilityState: string;
  stockQuantity: number | null;
  shipsTo: string[];
  deliveryMinDays: number | null;
  deliveryMaxDays: number | null;
  verifiedAt: string | null;
  verificationNotes: string;
  lastCheckedAt: string | null;
  updatedAt: string;
}

function parseShipsTo(json: string): string[] {
  try {
    const parsed = JSON.parse(json) as unknown;
    return Array.isArray(parsed) ? parsed.map(String).filter((entry) => /^[A-Z]{2}$/.test(entry)) : [];
  } catch {
    return [];
  }
}

function supplyDTO(row: Record<string, unknown>): AdminSupplyRecord {
  return {
    id: Number(row.id),
    productId: Number(row.product_id),
    productTitle: String(row.product_title),
    productStatus: String(row.product_status),
    variantId: row.variant_id === null ? null : Number(row.variant_id),
    supplierId: Number(row.supplier_id),
    supplierName: String(row.supplier_name),
    supplierProductUrl: String(row.supplier_product_url),
    supplierItemId: row.supplier_item_id === null ? null : String(row.supplier_item_id),
    costMinor: Number(row.cost_minor),
    shippingCostMinor: Number(row.shipping_cost_minor),
    otherCostMinor: Number(row.other_cost_minor),
    costCurrency: String(row.cost_currency),
    availabilityState: String(row.availability_state),
    stockQuantity: row.stock_quantity === null ? null : Number(row.stock_quantity),
    shipsTo: parseShipsTo(String(row.ships_to_json)),
    deliveryMinDays: row.delivery_min_days === null ? null : Number(row.delivery_min_days),
    deliveryMaxDays: row.delivery_max_days === null ? null : Number(row.delivery_max_days),
    verifiedAt: row.verified_at === null ? null : String(row.verified_at),
    verificationNotes: String(row.verification_notes),
    lastCheckedAt: row.last_checked_at === null ? null : String(row.last_checked_at),
    updatedAt: String(row.updated_at),
  };
}

export function listSupplyRecords(actor: AuthUser, db: DatabaseSync = getDb()): AdminSupplyRecord[] {
  assertAdmin(actor);
  const rows = db
    .prepare(
      `SELECT sp.id, sp.product_id, p.title AS product_title, p.status AS product_status, sp.variant_id,
              sp.supplier_id, s.name AS supplier_name, sp.supplier_product_url, sp.supplier_item_id,
              sp.cost_minor, sp.shipping_cost_minor, sp.other_cost_minor, sp.cost_currency,
              sp.availability_state, sp.stock_quantity, sp.ships_to_json, sp.delivery_min_days,
              sp.delivery_max_days, sp.verified_at, sp.verification_notes, sp.last_checked_at, sp.updated_at
       FROM shop_product_supply sp
       JOIN shop_products p ON p.id = sp.product_id
       JOIN shop_suppliers s ON s.id = sp.supplier_id
       ORDER BY sp.updated_at DESC, sp.id DESC`,
    )
    .all() as Array<Record<string, unknown>>;
  return rows.map(supplyDTO);
}

export function getSupplyRecord(
  supplyId: number,
  actor: AuthUser,
  db: DatabaseSync = getDb(),
): AdminSupplyRecord | null {
  assertAdmin(actor);
  return listSupplyRecords(actor, db).find((record) => record.id === supplyId) ?? null;
}


function assertCountriesExist(db: DatabaseSync, countryCodes: string[]): void {
  for (const countryCode of new Set(countryCodes)) {
    const exists = db
      .prepare("SELECT code FROM shop_countries WHERE code = ? AND is_active = 1")
      .get(countryCode) as { code: string } | undefined;
    if (!exists) throw new Error(`Country ${countryCode} is not in the active country directory`);
  }
}

function syncSupplyDestinationsFromShipsTo(
  db: DatabaseSync,
  supplyId: number,
  countryCodes: string[],
  facts: {
    shippingCostMinor: number;
    currency: string;
    deliveryMinDays: number | null;
    deliveryMaxDays: number | null;
    verificationNotes: string;
    markVerified: boolean;
  },
): void {
  const desired = [...new Set(countryCodes)];
  assertCountriesExist(db, desired);
  const existing = db
    .prepare("SELECT country_code AS countryCode FROM shop_product_supply_destinations WHERE supply_id = ?")
    .all(supplyId) as Array<{ countryCode: string }>;
  const desiredSet = new Set(desired);
  const deleteStmt = db.prepare("DELETE FROM shop_product_supply_destinations WHERE supply_id = ? AND country_code = ?");
  for (const row of existing) {
    if (!desiredSet.has(row.countryCode)) deleteStmt.run(supplyId, row.countryCode);
  }
  const existingSet = new Set(existing.map((row) => row.countryCode));
  const insert = db.prepare(
    `INSERT INTO shop_product_supply_destinations (
      supply_id, country_code, shipping_cost_minor, currency, delivery_min_days, delivery_max_days,
      verified_at, notes, fact_source
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'inherited')`,
  );
  for (const countryCode of desired) {
    if (existingSet.has(countryCode)) continue;
    insert.run(
      supplyId,
      countryCode,
      facts.shippingCostMinor,
      facts.currency,
      facts.deliveryMinDays,
      facts.deliveryMaxDays,
      facts.markVerified ? new Date().toISOString().slice(0, 19).replace("T", " ") : null,
      facts.verificationNotes,
    );
  }
  // Existing inherited rows are copies of base supplier facts, not intentional
  // country overrides. Propagate base shipping/delivery/verification changes so
  // checkout can never continue using stale copied economics. Custom rows are
  // preserved because their provenance proves an administrator intentionally
  // verified different country facts.
  db.prepare(
    `UPDATE shop_product_supply_destinations
     SET shipping_cost_minor = ?, currency = ?, delivery_min_days = ?, delivery_max_days = ?,
         verified_at = CASE WHEN ? THEN datetime('now') ELSE NULL END,
         notes = ?, updated_at = datetime('now')
     WHERE supply_id = ? AND fact_source = 'inherited'`,
  ).run(
    facts.shippingCostMinor,
    facts.currency,
    facts.deliveryMinDays,
    facts.deliveryMaxDays,
    facts.markVerified ? 1 : 0,
    facts.verificationNotes,
    supplyId,
  );
  db.prepare(
    `UPDATE shop_product_supply
     SET ships_to_json = COALESCE((
       SELECT json_group_array(country_code) FROM (
         SELECT DISTINCT country_code FROM shop_product_supply_destinations
         WHERE supply_id = ? AND verified_at IS NOT NULL ORDER BY country_code
       )
     ), '[]'), updated_at = datetime('now') WHERE id = ?`,
  ).run(supplyId, supplyId);
}

/** Updates private supplier economics/availability only after admin verification input. */
export function updateSupplyRecord(
  supplyId: number,
  input: unknown,
  actor: AuthUser,
  db: DatabaseSync = getDb(),
): AdminSupplyRecord {
  assertAdmin(actor);
  const parsed = supplyUpdateSchema.parse(input);
  if (
    parsed.deliveryMinDays != null &&
    parsed.deliveryMaxDays != null &&
    parsed.deliveryMaxDays < parsed.deliveryMinDays
  ) {
    throw new Error("Maximum delivery days cannot be less than minimum delivery days");
  }
  assertCountriesExist(db, parsed.shipsTo);

  db.exec("BEGIN IMMEDIATE");
  try {
    const result = db
      .prepare(
        `UPDATE shop_product_supply
         SET supplier_product_url = ?, supplier_item_id = ?, cost_minor = ?, shipping_cost_minor = ?,
             other_cost_minor = ?, cost_currency = ?, availability_state = ?, stock_quantity = ?,
             delivery_min_days = ?, delivery_max_days = ?, verification_notes = ?,
             verified_at = CASE WHEN ? THEN datetime('now') ELSE NULL END,
             last_checked_at = datetime('now'), updated_at = datetime('now')
         WHERE id = ?`,
      )
      .run(
        parsed.supplierProductUrl,
        parsed.supplierItemId ?? null,
        parsed.costMinor,
        parsed.shippingCostMinor,
        parsed.otherCostMinor,
        parsed.costCurrency,
        parsed.availabilityState,
        parsed.stockQuantity ?? null,
        parsed.deliveryMinDays ?? null,
        parsed.deliveryMaxDays ?? null,
        parsed.verificationNotes,
        parsed.markVerified ? 1 : 0,
        supplyId,
      );
    if (Number(result.changes) === 0) throw new Error("Supply record not found");

    // ships_to_json is only an admin convenience projection. The destination
    // table is the authoritative checkout/pricing evidence, so edits must add,
    // remove and propagate inherited rows there atomically rather than diverging.
    // Custom per-country facts have explicit provenance and are preserved.
    syncSupplyDestinationsFromShipsTo(db, supplyId, parsed.shipsTo, {
      shippingCostMinor: parsed.shippingCostMinor,
      currency: parsed.costCurrency,
      deliveryMinDays: parsed.deliveryMinDays ?? null,
      deliveryMaxDays: parsed.deliveryMaxDays ?? null,
      verificationNotes: parsed.verificationNotes,
      markVerified: parsed.markVerified,
    });

    auditAdminAction({
      actor,
      action: "supply_record_updated",
      entityType: "shop_product_supply",
      entityId: supplyId,
      details: {
        availabilityState: parsed.availabilityState,
        shipsTo: parsed.shipsTo,
        verified: parsed.markVerified,
      },
      db,
    });
    const product = db.prepare("SELECT product_id AS productId FROM shop_product_supply WHERE id = ?").get(supplyId) as
      | { productId: number }
      | undefined;
    if (!product) throw new Error("Supply record not found after update");
    refreshCanonicalPriceSnapshots({ productIds: [product.productId], actorUserId: actor.id, db });
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  const record = getSupplyRecord(supplyId, actor, db);
  if (!record) throw new Error("Supply record not found after update");
  return record;
}

const supplyCreateSchema = supplyUpdateSchema.extend({
  productId: z.number().int().positive(),
  supplierId: z.number().int().positive(),
  variantId: z.number().int().positive().nullable().optional(),
  supplierVariantId: z.string().max(160).nullable().optional(),
});

/** Creates an exact generic or variant-specific verified supply record. */
export function createSupplyRecord(
  input: unknown,
  actor: AuthUser,
  db: DatabaseSync = getDb(),
): AdminSupplyRecord {
  assertAdmin(actor);
  const parsed = supplyCreateSchema.parse(input);
  if (
    parsed.deliveryMinDays != null &&
    parsed.deliveryMaxDays != null &&
    parsed.deliveryMaxDays < parsed.deliveryMinDays
  ) {
    throw new Error("Maximum delivery days cannot be less than minimum delivery days");
  }
  assertCountriesExist(db, parsed.shipsTo);
  const product = db.prepare("SELECT id FROM shop_products WHERE id = ?").get(parsed.productId);
  if (!product) throw new Error("Product not found");
  const supplier = db.prepare("SELECT id FROM shop_suppliers WHERE id = ?").get(parsed.supplierId);
  if (!supplier) throw new Error("Supplier not found");
  const variantId = parsed.variantId ?? null;
  if (variantId) {
    const variant = db
      .prepare("SELECT id, supplier_variant_id AS supplierVariantId FROM shop_product_variants WHERE id = ? AND product_id = ?")
      .get(variantId, parsed.productId) as { id: number; supplierVariantId: string | null } | undefined;
    if (!variant) throw new Error("Variant does not belong to this product");
    parsed.supplierVariantId ??= variant.supplierVariantId;
  }

  let createdSupplyId = 0;
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = db.prepare(
      `INSERT INTO shop_product_supply (
        product_id, variant_id, supplier_id, supplier_product_url, supplier_item_id,
        supplier_variant_id, cost_minor, shipping_cost_minor, other_cost_minor, cost_currency,
        availability_state, stock_quantity, ships_to_json, delivery_min_days, delivery_max_days,
        verified_at, verification_notes, last_checked_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?, datetime('now'))`,
    ).run(
      parsed.productId,
      variantId,
      parsed.supplierId,
      parsed.supplierProductUrl,
      parsed.supplierItemId ?? null,
      parsed.supplierVariantId ?? null,
      parsed.costMinor,
      parsed.shippingCostMinor,
      parsed.otherCostMinor,
      parsed.costCurrency,
      parsed.availabilityState,
      parsed.stockQuantity ?? null,
      parsed.deliveryMinDays ?? null,
      parsed.deliveryMaxDays ?? null,
      parsed.markVerified ? new Date().toISOString().slice(0, 19).replace("T", " ") : null,
      parsed.verificationNotes,
    );
    const supplyId = Number(result.lastInsertRowid);
    createdSupplyId = supplyId;
    syncSupplyDestinationsFromShipsTo(db, supplyId, parsed.shipsTo, {
      shippingCostMinor: parsed.shippingCostMinor,
      currency: parsed.costCurrency,
      deliveryMinDays: parsed.deliveryMinDays ?? null,
      deliveryMaxDays: parsed.deliveryMaxDays ?? null,
      verificationNotes: parsed.verificationNotes,
      markVerified: parsed.markVerified,
    });
    auditAdminAction({
      actor,
      action: variantId ? "variant_supply_record_created" : "supply_record_created",
      entityType: "shop_product_supply",
      entityId: supplyId,
      details: { productId: parsed.productId, variantId, verified: parsed.markVerified },
      db,
    });
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  if (!createdSupplyId) throw new Error("Supply record creation failed");
  refreshCanonicalPriceSnapshots({ productIds: [parsed.productId], actorUserId: actor.id, db });
  const record = getSupplyRecord(createdSupplyId, actor, db);
  if (!record) throw new Error("Supply record not found after creation");
  return record;
}

const destinationSchema = z.object({
  countryCode: z.string().regex(/^[A-Z]{2}$/),
  shippingCostMinor: z.number().int().min(0).nullable().optional(),
  currency: z.string().regex(/^[A-Z]{3}$/).nullable().optional(),
  deliveryMinDays: z.number().int().min(0).nullable().optional(),
  deliveryMaxDays: z.number().int().min(0).nullable().optional(),
  notes: z.string().max(1000).default(""),
  verified: z.boolean().default(true),
});

export interface SupplyDestinationDTO {
  id: number;
  supplyId: number;
  countryCode: string;
  shippingCostMinor: number | null;
  currency: string | null;
  deliveryMinDays: number | null;
  deliveryMaxDays: number | null;
  verifiedAt: string | null;
  notes: string;
  factSource: "inherited" | "custom";
  updatedAt: string;
}

export function listSupplyDestinations(
  supplyId: number,
  actor: AuthUser,
  db: DatabaseSync = getDb(),
): SupplyDestinationDTO[] {
  assertAdmin(actor);
  return db
    .prepare(
      `SELECT id, supply_id AS supplyId, country_code AS countryCode, shipping_cost_minor AS shippingCostMinor,
              currency, delivery_min_days AS deliveryMinDays, delivery_max_days AS deliveryMaxDays,
              verified_at AS verifiedAt, notes, fact_source AS factSource, updated_at AS updatedAt
       FROM shop_product_supply_destinations WHERE supply_id = ? ORDER BY country_code ASC`,
    )
    .all(supplyId) as unknown as SupplyDestinationDTO[];
}

/** Records one destination-specific manually verified supplier shipping/delivery fact. */
export function upsertSupplyDestination(
  supplyId: number,
  input: unknown,
  actor: AuthUser,
  db: DatabaseSync = getDb(),
): SupplyDestinationDTO {
  assertAdmin(actor);
  const parsed = destinationSchema.parse(input);
  if (
    parsed.verified &&
    (parsed.shippingCostMinor == null || !parsed.currency)
  ) {
    throw new Error("A verified destination requires an exact shipping cost and currency; leave it unverified instead of inheriting delivery cost");
  }
  if (
    parsed.deliveryMinDays != null &&
    parsed.deliveryMaxDays != null &&
    parsed.deliveryMaxDays < parsed.deliveryMinDays
  ) {
    throw new Error("Maximum delivery days cannot be less than minimum delivery days");
  }
  const supply = db.prepare("SELECT id FROM shop_product_supply WHERE id = ?").get(supplyId) as
    | { id: number }
    | undefined;
  if (!supply) throw new Error("Supply record not found");
  assertCountriesExist(db, [parsed.countryCode]);
  db.prepare(
    `INSERT INTO shop_product_supply_destinations (
      supply_id, country_code, shipping_cost_minor, currency, delivery_min_days, delivery_max_days,
      verified_at, notes, fact_source
    ) VALUES (?, ?, ?, ?, ?, ?, CASE WHEN ? THEN datetime('now') ELSE NULL END, ?, 'custom')
    ON CONFLICT(supply_id, country_code) DO UPDATE SET
      shipping_cost_minor = excluded.shipping_cost_minor,
      currency = excluded.currency,
      delivery_min_days = excluded.delivery_min_days,
      delivery_max_days = excluded.delivery_max_days,
      verified_at = excluded.verified_at,
      notes = excluded.notes,
      fact_source = 'custom',
      updated_at = datetime('now')`,
  ).run(
    supplyId,
    parsed.countryCode,
    parsed.shippingCostMinor ?? null,
    parsed.currency ?? null,
    parsed.deliveryMinDays ?? null,
    parsed.deliveryMaxDays ?? null,
    parsed.verified ? 1 : 0,
    parsed.notes,
  );
  db.prepare(
    `UPDATE shop_product_supply
     SET ships_to_json = (
       SELECT json_group_array(country_code) FROM (
         SELECT DISTINCT country_code FROM shop_product_supply_destinations WHERE supply_id = ? AND verified_at IS NOT NULL ORDER BY country_code
       )
     ), updated_at = datetime('now') WHERE id = ?`,
  ).run(supplyId, supplyId);
  auditAdminAction({
    actor,
    action: "supply_destination_verified",
    entityType: "shop_product_supply",
    entityId: supplyId,
    details: { countryCode: parsed.countryCode },
    db,
  });
  const destination = listSupplyDestinations(supplyId, actor, db).find(
    (entry) => entry.countryCode === parsed.countryCode,
  );
  if (!destination) throw new Error("Destination save failed");
  return destination;
}

export function deleteSupplyDestination(
  supplyId: number,
  countryCode: string,
  actor: AuthUser,
  db: DatabaseSync = getDb(),
): void {
  assertAdmin(actor);
  if (!/^[A-Z]{2}$/.test(countryCode)) throw new Error("Invalid country code");
  const result = db
    .prepare("DELETE FROM shop_product_supply_destinations WHERE supply_id = ? AND country_code = ?")
    .run(supplyId, countryCode);
  if (Number(result.changes) === 0) throw new Error("Destination not found");
  db.prepare(
    `UPDATE shop_product_supply
     SET ships_to_json = COALESCE((
       SELECT json_group_array(country_code) FROM (
         SELECT DISTINCT country_code FROM shop_product_supply_destinations WHERE supply_id = ? AND verified_at IS NOT NULL ORDER BY country_code
       )
     ), '[]'), updated_at = datetime('now') WHERE id = ?`,
  ).run(supplyId, supplyId);
  auditAdminAction({
    actor,
    action: "supply_destination_removed",
    entityType: "shop_product_supply",
    entityId: supplyId,
    details: { countryCode },
    db,
  });
}

export interface ImportJobListItem {
  id: number;
  importType: "manual" | "aliexpress_api";
  status: string;
  supplierUrl: string | null;
  error: string | null;
  productId: number | null;
  productTitle: string | null;
  createdAt: string;
  verifiedAt: string | null;
}

/** Lists provenance metadata without returning raw input payloads. */
export function listImportJobs(actor: AuthUser, db: DatabaseSync = getDb()): ImportJobListItem[] {
  assertAdmin(actor);
  return db
    .prepare(
      `SELECT j.id, j.import_type AS importType, j.status, j.supplier_url AS supplierUrl, j.error,
              j.product_id AS productId, p.title AS productTitle, j.created_at AS createdAt, j.verified_at AS verifiedAt
       FROM shop_import_jobs j LEFT JOIN shop_products p ON p.id = j.product_id
       ORDER BY j.id DESC LIMIT 200`,
    )
    .all() as unknown as ImportJobListItem[];
}
