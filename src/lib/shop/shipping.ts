import "server-only";

import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { isAdminUser, type AuthUser } from "../auth";
import { getDb } from "../db";
import { refreshCanonicalPriceSnapshots } from "./pricing";
import { assertCustomerSafeText, assertNoConfiguredSupplierName } from "./privacy";

function assertAdmin(actor: AuthUser): void {
  if (!isAdminUser(actor)) throw new Error("Administrator access required");
}

function assertShippingTextSafe(db: DatabaseSync, value: string | null | undefined, label: string): void {
  assertCustomerSafeText(value, label);
  const supplierNames = (db.prepare("SELECT name FROM shop_suppliers").all() as Array<{ name: string }>).map((row) => row.name);
  assertNoConfiguredSupplierName(value, label, supplierNames);
}

const fxSchema = z.object({
  baseCurrency: z.string().regex(/^[A-Z]{3}$/),
  targetCurrency: z.string().regex(/^[A-Z]{3}$/),
  rate: z.string().regex(/^\d+(?:\.\d+)?$/),
  source: z.string().min(2).max(240),
  fetchedAt: z.string().datetime(),
});

/** Admin-entered or vetted-provider FX rate; stores source and retrieval time for audit. */
export function setFxRate(
  input: z.input<typeof fxSchema>,
  actor: AuthUser,
  db: DatabaseSync = getDb(),
): number {
  assertAdmin(actor);
  const parsed = fxSchema.parse(input);
  db.prepare(
    "UPDATE shop_fx_rates SET active = 0 WHERE base_currency = ? AND target_currency = ?",
  ).run(parsed.baseCurrency, parsed.targetCurrency);
  const result = db
    .prepare(
      `INSERT INTO shop_fx_rates (base_currency, target_currency, rate, source, fetched_at, active, created_by)
       VALUES (?, ?, ?, ?, ?, 1, ?)`,
    )
    .run(
      parsed.baseCurrency,
      parsed.targetCurrency,
      parsed.rate,
      parsed.source,
      parsed.fetchedAt,
      actor.id,
    );
  const id = Number(result.lastInsertRowid);
  // FX replacement changes canonical customer selling economics. Refresh audit
  // snapshots; live public reads recalculate independently and fail closed if a
  // required conversion is absent.
  refreshCanonicalPriceSnapshots({ actorUserId: actor.id, db });
  return id;
}

const zoneSchema = z.object({
  name: z.string().min(2).max(120),
  description: z.string().max(1000).default(""),
  importDutyNotice: z.string().max(2000).default(""),
  countryCodes: z.array(z.string().regex(/^[A-Z]{2}$/)).min(1),
});

export function createShippingZone(
  input: z.input<typeof zoneSchema>,
  actor: AuthUser,
  db: DatabaseSync = getDb(),
): number {
  assertAdmin(actor);
  const parsed = zoneSchema.parse(input);
  assertShippingTextSafe(db, parsed.name, "Shipping zone name");
  assertShippingTextSafe(db, parsed.description, "Shipping zone description");
  assertShippingTextSafe(db, parsed.importDutyNotice, "Import duty notice");
  for (const countryCode of new Set(parsed.countryCodes)) {
    const country = db.prepare("SELECT code FROM shop_countries WHERE code = ? AND is_active = 1").get(countryCode);
    if (!country) throw new Error(`Country ${countryCode} is not in the active country directory`);
  }
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = db
      .prepare("INSERT INTO shop_shipping_zones (name, description, import_duty_notice) VALUES (?, ?, ?)")
      .run(parsed.name, parsed.description, parsed.importDutyNotice);
    const zoneId = Number(result.lastInsertRowid);
    const insertCountry = db.prepare(
      "INSERT INTO shop_shipping_zone_countries (zone_id, country_code) VALUES (?, ?)",
    );
    for (const country of new Set(parsed.countryCodes)) insertCountry.run(zoneId, country);
    db.exec("COMMIT");
    return zoneId;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

const rateSchema = z.object({
  zoneId: z.number().int().positive(),
  name: z.string().min(2).max(160),
  minDeliveryDays: z.number().int().min(0).nullable().optional(),
  maxDeliveryDays: z.number().int().min(0).nullable().optional(),
  priceMinor: z.number().int().min(0),
  currency: z.string().regex(/^[A-Z]{3}$/),
});

/** Customer shipping charge configuration. It must never be invented automatically. */
export function createShippingRate(
  input: z.input<typeof rateSchema>,
  actor: AuthUser,
  db: DatabaseSync = getDb(),
): number {
  assertAdmin(actor);
  const parsed = rateSchema.parse(input);
  assertShippingTextSafe(db, parsed.name, "Shipping rate name");
  if (
    parsed.minDeliveryDays != null &&
    parsed.maxDeliveryDays != null &&
    parsed.maxDeliveryDays < parsed.minDeliveryDays
  ) {
    throw new Error("Maximum delivery days cannot be less than minimum delivery days");
  }
  const result = db
    .prepare(
      `INSERT INTO shop_shipping_rates (zone_id, name, min_delivery_days, max_delivery_days, price_minor, currency)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      parsed.zoneId,
      parsed.name,
      parsed.minDeliveryDays ?? null,
      parsed.maxDeliveryDays ?? null,
      parsed.priceMinor,
      parsed.currency,
    );
  return Number(result.lastInsertRowid);
}


const zoneUpdateSchema = zoneSchema.extend({
  active: z.boolean().default(true),
});

/** Updates/deactivates a zone and atomically corrects its country membership. */
export function updateShippingZone(
  zoneId: number,
  input: z.input<typeof zoneUpdateSchema>,
  actor: AuthUser,
  db: DatabaseSync = getDb(),
): void {
  assertAdmin(actor);
  const parsed = zoneUpdateSchema.parse(input);
  assertShippingTextSafe(db, parsed.name, "Shipping zone name");
  assertShippingTextSafe(db, parsed.description, "Shipping zone description");
  assertShippingTextSafe(db, parsed.importDutyNotice, "Import duty notice");
  for (const countryCode of new Set(parsed.countryCodes)) {
    const country = db.prepare("SELECT code FROM shop_countries WHERE code = ? AND is_active = 1").get(countryCode);
    if (!country) throw new Error(`Country ${countryCode} is not in the active country directory`);
  }
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = db
      .prepare("UPDATE shop_shipping_zones SET name = ?, description = ?, import_duty_notice = ?, active = ?, updated_at = datetime('now') WHERE id = ?")
      .run(parsed.name, parsed.description, parsed.importDutyNotice, parsed.active ? 1 : 0, zoneId);
    if (Number(result.changes) === 0) throw new Error("Shipping zone not found");
    db.prepare("DELETE FROM shop_shipping_zone_countries WHERE zone_id = ?").run(zoneId);
    const insertCountry = db.prepare("INSERT INTO shop_shipping_zone_countries (zone_id, country_code) VALUES (?, ?)");
    for (const country of new Set(parsed.countryCodes)) insertCountry.run(zoneId, country);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

const rateUpdateSchema = rateSchema.extend({
  active: z.boolean().default(true),
});

/** Updates/deactivates a customer shipping rate; rates are never invented. */
export function updateShippingRate(
  rateId: number,
  input: z.input<typeof rateUpdateSchema>,
  actor: AuthUser,
  db: DatabaseSync = getDb(),
): void {
  assertAdmin(actor);
  const parsed = rateUpdateSchema.parse(input);
  assertShippingTextSafe(db, parsed.name, "Shipping rate name");
  if (
    parsed.minDeliveryDays != null &&
    parsed.maxDeliveryDays != null &&
    parsed.maxDeliveryDays < parsed.minDeliveryDays
  ) {
    throw new Error("Maximum delivery days cannot be less than minimum delivery days");
  }
  const result = db
    .prepare(
      `UPDATE shop_shipping_rates
       SET zone_id = ?, name = ?, min_delivery_days = ?, max_delivery_days = ?, price_minor = ?, currency = ?, active = ?, updated_at = datetime('now')
       WHERE id = ?`,
    )
    .run(
      parsed.zoneId,
      parsed.name,
      parsed.minDeliveryDays ?? null,
      parsed.maxDeliveryDays ?? null,
      parsed.priceMinor,
      parsed.currency,
      parsed.active ? 1 : 0,
      rateId,
    );
  if (Number(result.changes) === 0) throw new Error("Shipping rate not found");
}

const countrySchema = z.object({
  code: z.string().regex(/^[A-Z]{2}$/),
  name: z.string().min(2).max(120),
  region: z.string().max(120).default(""),
  isActive: z.boolean().default(true),
});

export function upsertShippingCountry(
  input: z.input<typeof countrySchema>,
  actor: AuthUser,
  db: DatabaseSync = getDb(),
): void {
  assertAdmin(actor);
  const parsed = countrySchema.parse(input);
  assertCustomerSafeText(parsed.name, "Country name");
  assertCustomerSafeText(parsed.region, "Country region");
  db.prepare(
    `INSERT INTO shop_countries (code, name, region, is_active) VALUES (?, ?, ?, ?)
     ON CONFLICT(code) DO UPDATE SET name = excluded.name, region = excluded.region,
       is_active = excluded.is_active, updated_at = datetime('now')`,
  ).run(parsed.code, parsed.name, parsed.region, parsed.isActive ? 1 : 0);
}

export function listSupportedCountries(db: DatabaseSync = getDb()): Array<{
  countryCode: string;
  zoneId: number;
  zoneName: string;
}> {
  return db
    .prepare(
      `SELECT c.country_code AS countryCode, z.id AS zoneId, z.name AS zoneName
       FROM shop_shipping_zone_countries c JOIN shop_shipping_zones z ON z.id = c.zone_id
       WHERE z.active = 1 ORDER BY c.country_code ASC`,
    )
    .all() as unknown as Array<{ countryCode: string; zoneId: number; zoneName: string }>;
}
