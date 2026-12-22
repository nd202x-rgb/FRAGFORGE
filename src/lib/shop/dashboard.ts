import "server-only";

import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { isAdminUser, type AuthUser } from "../auth";
import { getDb } from "../db";
import { auditAdminAction } from "./admin";
import { requiredSingleLineString, singleLineString } from "../validation";
import { convertMinorAmount } from "./pricing-core";
import { assertSingleActiveSellingCurrency, latestFxRate, refreshCanonicalPriceSnapshots } from "./pricing";
import { sanitizeSupplierDescription } from "./catalog";
import { assertCustomerSafeText, structuralPublicUrlIssue } from "./privacy";
import { removeLocalProductImageFileIfUnreferenced } from "./media";

function assertAdmin(actor: AuthUser): void {
  if (!isAdminUser(actor)) throw new Error("Administrator access required");
}

function count(db: DatabaseSync, sql: string, ...params: Array<string | number>): number {
  return Number((db.prepare(sql).get(...params) as { count: number }).count);
}

export interface CurrencyAmount {
  amountMinor: number;
  currency: string;
}

export interface AdminOverviewMetrics {
  orders: {
    total: number;
    pendingPayment: number;
    paid: number;
    fulfillmentInProgress: number;
    delivered: number;
    cancelledOrRefunded: number;
  };
  revenue: CurrencyAmount[];
  /**
   * Product-line contribution only: item selling prices minus immutable
   * order-time supplier product/shipping/other costs. It deliberately excludes
   * customer shipping revenue, payment fees, refunds, taxes and operational
   * costs, so it is not represented as total business profit.
   */
  productLineContribution: CurrencyAmount[];
  contributionCoverage: { pricedItems: number; unpricedItems: number };
  products: {
    total: number;
    published: number;
    pendingApproval: number;
    draft: number;
    rejectedOrUnpublished: number;
  };
  customers: { totalRegistered: number; orderingCustomers: number };
  suppliers: number;
  moderation: { openReports: number };
  emails: { pendingOutbox: number; failedOutbox: number };
  payments: { manualReviewPending: number };
}

/**
 * Product-line contribution uses immutable order-time supplier purchase rows
 * converted into each order's currency. It intentionally does not add customer
 * shipping_minor because no coherent payment-fee/refund/shipping-cost allocation
 * ledger exists yet; naming it contribution rather than profit prevents a false
 * owner decision metric. Incomplete rows are excluded transparently.
 */
export function getAdminOverviewMetrics(actor: AuthUser, db: DatabaseSync = getDb()): AdminOverviewMetrics {
  assertAdmin(actor);

  const revenueRows = db
    .prepare(
      `SELECT o.currency,
              COALESCE(SUM(CASE
                WHEN o.total_minor - COALESCE(p.refunded_minor, 0) > 0
                THEN o.total_minor - COALESCE(p.refunded_minor, 0)
                ELSE 0
              END), 0) AS amount
       FROM shop_orders o
       LEFT JOIN (
         SELECT order_id, SUM(refunded_minor) AS refunded_minor
         FROM shop_payments
         WHERE COALESCE(reconciliation_state, '') NOT LIKE 'duplicate_capture%'
         GROUP BY order_id
       ) p ON p.order_id = o.id
       WHERE o.payment_status IN ('paid','partially_refunded') AND o.status NOT IN ('cancelled')
       GROUP BY o.currency ORDER BY o.currency`,
    )
    .all() as Array<{ currency: string; amount: number }>;

  const items = db
    .prepare(
      `SELECT i.quantity, i.unit_price_minor, o.currency AS order_currency,
              so.purchase_cost_minor, so.shipping_cost_minor, so.other_cost_minor, so.currency AS supplier_currency
       FROM shop_order_items i
       JOIN shop_orders o ON o.id = i.order_id
       LEFT JOIN shop_supplier_orders so ON so.order_item_id = i.id
       WHERE o.payment_status IN ('paid','partially_refunded') AND o.status NOT IN ('cancelled')`,
    )
    .all() as Array<{
    quantity: number;
    unit_price_minor: number;
    order_currency: string;
    purchase_cost_minor: number | null;
    shipping_cost_minor: number | null;
    other_cost_minor: number | null;
    supplier_currency: string | null;
  }>;

  const profitByCurrency = new Map<string, number>();
  const revenueByCurrency = new Map<string, number>();
  for (const row of revenueRows) revenueByCurrency.set(row.currency, row.amount);

  let pricedItems = 0;
  let unpricedItems = 0;
  for (const item of items) {
    if (
      item.purchase_cost_minor === null ||
      item.shipping_cost_minor === null ||
      item.other_cost_minor === null ||
      !item.supplier_currency
    ) {
      // Pre-fix/incomplete rows are never "corrected" from mutable current
      // supplier records: historical profit must use the immutable order-time
      // supplier purchase snapshot or be excluded transparently.
      unpricedItems += 1;
      continue;
    }
    try {
      const unitCostSource = item.purchase_cost_minor + item.shipping_cost_minor + item.other_cost_minor;
      const rate = latestFxRate(db, item.supplier_currency, item.order_currency);
      const unitCostOrderCurrency = convertMinorAmount(unitCostSource, rate);
      const lineProfit = (item.unit_price_minor - unitCostOrderCurrency) * item.quantity;
      profitByCurrency.set(item.order_currency, (profitByCurrency.get(item.order_currency) ?? 0) + lineProfit);
      pricedItems += 1;
    } catch {
      unpricedItems += 1;
    }
  }
  return {
    orders: {
      total: count(db, "SELECT COUNT(*) AS count FROM shop_orders"),
      pendingPayment: count(
        db,
        "SELECT COUNT(*) AS count FROM shop_orders WHERE payment_status IN ('unpaid','pending') AND status NOT IN ('cancelled','refunded')",
      ),
      paid: count(db, "SELECT COUNT(*) AS count FROM shop_orders WHERE payment_status = 'paid'"),
      fulfillmentInProgress: count(
        db,
        "SELECT COUNT(*) AS count FROM shop_orders WHERE status IN ('paid','confirmed','processing','purchased_from_supplier','shipped')",
      ),
      delivered: count(db, "SELECT COUNT(*) AS count FROM shop_orders WHERE status = 'delivered'"),
      cancelledOrRefunded: count(
        db,
        "SELECT COUNT(*) AS count FROM shop_orders WHERE status IN ('cancelled','refunded')",
      ),
    },
    revenue: [...revenueByCurrency.entries()].map(([currency, amountMinor]) => ({ currency, amountMinor })),
    productLineContribution: [...profitByCurrency.entries()].map(([currency, amountMinor]) => ({ currency, amountMinor })),
    contributionCoverage: { pricedItems, unpricedItems },
    products: {
      total: count(db, "SELECT COUNT(*) AS count FROM shop_products"),
      published: count(db, "SELECT COUNT(*) AS count FROM shop_products WHERE status = 'published'"),
      pendingApproval: count(
        db,
        "SELECT COUNT(*) AS count FROM shop_products WHERE status IN ('pending_approval','approved') OR content_rights_status = 'unverified' OR authenticity_status = 'unverified'",
      ),
      draft: count(db, "SELECT COUNT(*) AS count FROM shop_products WHERE status = 'draft'"),
      rejectedOrUnpublished: count(
        db,
        "SELECT COUNT(*) AS count FROM shop_products WHERE status IN ('rejected','unpublished')",
      ),
    },
    customers: {
      totalRegistered: count(db, "SELECT COUNT(*) AS count FROM users"),
      orderingCustomers: count(db, "SELECT COUNT(DISTINCT customer_email) AS count FROM shop_orders"),
    },
    suppliers: count(db, "SELECT COUNT(*) AS count FROM shop_suppliers"),
    moderation: { openReports: count(db, "SELECT COUNT(*) AS count FROM community_reports WHERE status IN ('open','under_review')") },
    emails: {
      pendingOutbox: count(db, "SELECT COUNT(*) AS count FROM shop_email_outbox WHERE status IN ('queued','sending')"),
      failedOutbox: count(db, "SELECT COUNT(*) AS count FROM shop_email_outbox WHERE status IN ('failed','disabled')"),
    },
    payments: {
      manualReviewPending: count(db, "SELECT COUNT(*) AS count FROM shop_payment_manual_reviews WHERE status IN ('pending','in_review')"),
    },
  };
}

export interface AdminProductEconomicsRow {
  productId: number;
  slug: string;
  title: string;
  status: string;
  categoryName: string | null;
  supplierName: string | null;
  supplierProductUrl: string | null;
  availabilityState: string | null;
  deliveryMinDays: number | null;
  deliveryMaxDays: number | null;
  supplierCostMinor: number | null;
  supplierShippingMinor: number | null;
  otherCostMinor: number | null;
  costCurrency: string | null;
  totalCostMinor: number | null;
  sellingPriceMinor: number | null;
  profitMinor: number | null;
  marginBp: number | null;
  sellingCurrency: string | null;
}

/** PRIVATE admin product economics table; never expose through /api/shop or customer pages. */
export function listAdminProductEconomics(actor: AuthUser, db: DatabaseSync = getDb()): AdminProductEconomicsRow[] {
  assertAdmin(actor);
  return db
    .prepare(
      `SELECT p.id AS productId, p.slug, p.title, p.status, c.name AS categoryName,
              sup.name AS supplierName, s.supplier_product_url AS supplierProductUrl,
              s.availability_state AS availabilityState, s.delivery_min_days AS deliveryMinDays,
              s.delivery_max_days AS deliveryMaxDays,
              s.cost_minor AS supplierCostMinor, s.shipping_cost_minor AS supplierShippingMinor,
              s.other_cost_minor AS otherCostMinor, s.cost_currency AS costCurrency,
              snap.total_cost_minor AS totalCostMinor, snap.selling_price_minor AS sellingPriceMinor,
              snap.profit_minor AS profitMinor, snap.margin_bp AS marginBp, snap.target_currency AS sellingCurrency
       FROM shop_products p
       LEFT JOIN shop_categories c ON c.id = p.category_id
       LEFT JOIN shop_product_supply s ON s.id = (
         SELECT s2.id FROM shop_product_supply s2 WHERE s2.product_id = p.id
         ORDER BY CASE WHEN s2.variant_id IS NULL THEN 0 ELSE 1 END, s2.id DESC LIMIT 1
       )
       LEFT JOIN shop_suppliers sup ON sup.id = s.supplier_id
       LEFT JOIN shop_price_calculation_snapshots snap ON snap.id = (
         SELECT sn.id FROM shop_price_calculation_snapshots sn WHERE sn.product_id = p.id AND sn.snapshot_kind = 'canonical' AND sn.destination_country_code IS NULL ORDER BY sn.id DESC LIMIT 1
       )
       ORDER BY p.id DESC`,
    )
    .all() as unknown as AdminProductEconomicsRow[];
}

export interface AdminPricingRuleRow {
  id: number;
  productId: number | null;
  productTitle: string | null;
  name: string;
  priority: number;
  profitType: "percentage" | "fixed" | "custom";
  profitPercentageBp: number | null;
  fixedProfitMinor: number | null;
  customPriceMinor: number | null;
  minimumProfitMinor: number;
  roundingIncrementMinor: number;
  roundingMode: string;
  targetCurrency: string;
  active: boolean;
  createdAt: string;
}

export function listPricingRules(actor: AuthUser, db: DatabaseSync = getDb()): AdminPricingRuleRow[] {
  assertAdmin(actor);
  const rows = db
    .prepare(
      `SELECT r.id, r.product_id AS productId, p.title AS productTitle, r.name, r.priority,
              r.profit_type AS profitType, r.profit_percentage_bp AS profitPercentageBp,
              r.fixed_profit_minor AS fixedProfitMinor, r.custom_price_minor AS customPriceMinor,
              r.minimum_profit_minor AS minimumProfitMinor, r.rounding_increment_minor AS roundingIncrementMinor,
              r.rounding_mode AS roundingMode, r.target_currency AS targetCurrency, r.active,
              r.created_at AS createdAt
       FROM shop_pricing_rules r LEFT JOIN shop_products p ON p.id = r.product_id
       ORDER BY r.product_id IS NOT NULL, r.priority DESC, r.id DESC`,
    )
    .all() as Array<Omit<AdminPricingRuleRow, "active"> & { active: number }>;
  return rows.map((row) => ({ ...row, active: row.active === 1 }));
}

export function setPricingRuleActive(actor: AuthUser, ruleId: number, active: boolean, db: DatabaseSync = getDb()): void {
  assertAdmin(actor);
  const existing = db.prepare("SELECT product_id, target_currency AS targetCurrency FROM shop_pricing_rules WHERE id = ?").get(ruleId) as
    | { product_id: number | null; targetCurrency: string }
    | undefined;
  if (!existing) throw new Error("Pricing rule not found");
  if (active) assertSingleActiveSellingCurrency(db, existing.targetCurrency, ruleId);
  const result = db
    .prepare("UPDATE shop_pricing_rules SET active = ?, updated_at = datetime('now') WHERE id = ?")
    .run(active ? 1 : 0, ruleId);
  if (Number(result.changes) === 0) throw new Error("Pricing rule not found");
  refreshCanonicalPriceSnapshots({ productIds: existing?.product_id ? [existing.product_id] : undefined, actorUserId: actor.id, db });
  auditAdminAction({ actor, action: active ? "pricing_rule_activate" : "pricing_rule_deactivate", entityType: "shop_pricing_rule", entityId: ruleId });
}

export function deletePricingRule(actor: AuthUser, ruleId: number, db: DatabaseSync = getDb()): void {
  assertAdmin(actor);
  const existing = db.prepare("SELECT product_id FROM shop_pricing_rules WHERE id = ?").get(ruleId) as
    | { product_id: number | null }
    | undefined;
  const result = db.prepare("DELETE FROM shop_pricing_rules WHERE id = ?").run(ruleId);
  if (Number(result.changes) === 0) throw new Error("Pricing rule not found");
  refreshCanonicalPriceSnapshots({ productIds: existing?.product_id ? [existing.product_id] : undefined, actorUserId: actor.id, db });
  auditAdminAction({ actor, action: "pricing_rule_delete", entityType: "shop_pricing_rule", entityId: ruleId });
}

export interface AdminFxRateRow {
  id: number;
  baseCurrency: string;
  targetCurrency: string;
  rate: string;
  source: string;
  fetchedAt: string;
  active: boolean;
  createdAt: string;
}

export function listFxRates(actor: AuthUser, db: DatabaseSync = getDb()): AdminFxRateRow[] {
  assertAdmin(actor);
  const rows = db
    .prepare(
      `SELECT id, base_currency AS baseCurrency, target_currency AS targetCurrency, rate, source,
              fetched_at AS fetchedAt, active, created_at AS createdAt
       FROM shop_fx_rates ORDER BY base_currency, target_currency, id DESC`,
    )
    .all() as Array<Omit<AdminFxRateRow, "active"> & { active: number }>;
  return rows.map((row) => ({ ...row, active: row.active === 1 }));
}

export interface AdminShippingZoneRow {
  id: number;
  name: string;
  description: string;
  importDutyNotice: string;
  active: boolean;
  countries: string[];
  rates: Array<{
    id: number;
    name: string;
    minDeliveryDays: number | null;
    maxDeliveryDays: number | null;
    priceMinor: number;
    currency: string;
    active: boolean;
  }>;
}

export function listShippingZonesAdmin(actor: AuthUser, db: DatabaseSync = getDb()): AdminShippingZoneRow[] {
  assertAdmin(actor);
  const zones = db
    .prepare(
      `SELECT id, name, description, import_duty_notice AS importDutyNotice, active
       FROM shop_shipping_zones ORDER BY id`,
    )
    .all() as Array<{ id: number; name: string; description: string; importDutyNotice: string; active: number }>;
  const countryStmt = db.prepare("SELECT country_code AS code FROM shop_shipping_zone_countries WHERE zone_id = ? ORDER BY country_code");
  const rateStmt = db.prepare(
    `SELECT id, name, min_delivery_days AS minDeliveryDays, max_delivery_days AS maxDeliveryDays,
            price_minor AS priceMinor, currency, active FROM shop_shipping_rates WHERE zone_id = ? ORDER BY id`,
  );
  return zones.map((zone) => ({
    id: zone.id,
    name: zone.name,
    description: zone.description,
    importDutyNotice: zone.importDutyNotice,
    active: zone.active === 1,
    countries: (countryStmt.all(zone.id) as Array<{ code: string }>).map((row) => row.code),
    rates: (rateStmt.all(zone.id) as Array<Omit<AdminShippingZoneRow["rates"][number], "active"> & { active: number }>).map((rate) => ({ ...rate, active: rate.active === 1 })),
  }));
}

export interface AdminArticleRow {
  id: number;
  slug: string;
  title: string;
  category: string;
  excerpt: string;
  status: string;
  publishedAt: string | null;
  updatedAt: string;
}

export function listEncyclopediaArticles(actor: AuthUser, db: DatabaseSync = getDb()): AdminArticleRow[] {
  assertAdmin(actor);
  const rows = db
    .prepare(
      `SELECT id, slug, title, category, excerpt, status, published_at AS publishedAt, updated_at AS updatedAt
       FROM encyclopedia_articles ORDER BY updated_at DESC`,
    )
    .all() as unknown as AdminArticleRow[];
  // node:sqlite rows have null prototypes; client components require plain objects.
  return rows.map((row) => ({
    id: row.id,
    slug: row.slug,
    title: row.title,
    category: row.category,
    excerpt: row.excerpt,
    status: row.status,
    publishedAt: row.publishedAt,
    updatedAt: row.updatedAt,
  }));
}

export function getEncyclopediaArticle(actor: AuthUser, id: number, db: DatabaseSync = getDb()) {
  assertAdmin(actor);
  return db
    .prepare(
      `SELECT id, slug, title, category, excerpt, body, status, published_at AS publishedAt, updated_at AS updatedAt
       FROM encyclopedia_articles WHERE id = ?`,
    )
    .get(id) as
    | {
        id: number;
        slug: string;
        title: string;
        category: string;
        excerpt: string;
        body: string;
        status: string;
        publishedAt: string | null;
        updatedAt: string;
      }
    | undefined;
}

export interface AdminReportRow {
  id: number;
  targetType: string;
  targetId: number;
  reason: string;
  details: string;
  status: string;
  reporterUsername: string;
  createdAt: string;
  targetPreview: string | null;
  targetStatus: string | null;
}

export function listCommunityReportsAdmin(actor: AuthUser, db: DatabaseSync = getDb()): AdminReportRow[] {
  assertAdmin(actor);
  const rows = db
    .prepare(
      `SELECT r.id, r.target_type AS targetType, r.target_id AS targetId, r.reason, r.details, r.status,
              u.username AS reporterUsername, r.created_at AS createdAt
       FROM community_reports r JOIN users u ON u.id = r.reporter_user_id
       ORDER BY CASE WHEN r.status IN ('open','under_review') THEN 0 ELSE 1 END, r.id DESC LIMIT 200`,
    )
    .all() as Array<Omit<AdminReportRow, "targetPreview" | "targetStatus">>;
  const postStmt = db.prepare("SELECT title, body, status FROM community_posts WHERE id = ?");
  const commentStmt = db.prepare("SELECT body, status FROM community_comments WHERE id = ?");
  const userStmt = db.prepare(
    `SELECT u.username, COALESCE(r.status, 'unrestricted') AS restrictionStatus
     FROM users u LEFT JOIN community_user_restrictions r ON r.user_id = u.id WHERE u.id = ?`,
  );
  return rows.map((row) => {
    let targetPreview: string | null = null;
    let targetStatus: string | null = null;
    if (row.targetType === "post") {
      const target = postStmt.get(row.targetId) as { title: string; body: string; status: string } | undefined;
      if (target) {
        targetPreview = `${target.title} — ${target.body}`.slice(0, 400);
        targetStatus = target.status;
      }
    } else if (row.targetType === "comment") {
      const target = commentStmt.get(row.targetId) as { body: string; status: string } | undefined;
      if (target) {
        targetPreview = target.body.slice(0, 400);
        targetStatus = target.status;
      }
    } else if (row.targetType === "user") {
      const target = userStmt.get(row.targetId) as { username: string; restrictionStatus: string } | undefined;
      if (target) {
        targetPreview = `Collector-community user @${target.username}`;
        targetStatus = target.restrictionStatus;
      }
    }
    return { ...row, targetPreview, targetStatus };
  });
}

export interface AdminCommunityPostRow {
  id: number;
  title: string;
  body: string;
  status: string;
  username: string;
  userId: number;
  createdAt: string;
  updatedAt: string;
  commentCount: number;
  reportCount: number;
}

/** Independent admin browser for every collector post, including unreported content. */
export function listCommunityPostsAdmin(actor: AuthUser, db: DatabaseSync = getDb()): AdminCommunityPostRow[] {
  assertAdmin(actor);
  const rows = db
    .prepare(
      `SELECT p.id, p.title, p.body, p.status, p.user_id AS userId, u.username,
              p.created_at AS createdAt, p.updated_at AS updatedAt,
              (SELECT COUNT(*) FROM community_comments c WHERE c.post_id = p.id) AS commentCount,
              (SELECT COUNT(*) FROM community_reports r WHERE r.target_type = 'post' AND r.target_id = p.id) AS reportCount
       FROM community_posts p JOIN users u ON u.id = p.user_id
       ORDER BY p.id DESC LIMIT 300`,
    )
    .all() as unknown as AdminCommunityPostRow[];
  return rows.map((row) => ({ ...row }));
}

export interface AdminCommunityCommentRow {
  id: number;
  postId: number;
  postTitle: string;
  body: string;
  status: string;
  username: string;
  userId: number;
  createdAt: string;
  updatedAt: string;
  reportCount: number;
}

/** Independent admin browser for every collector comment, including unreported content. */
export function listCommunityCommentsAdmin(actor: AuthUser, db: DatabaseSync = getDb()): AdminCommunityCommentRow[] {
  assertAdmin(actor);
  const rows = db
    .prepare(
      `SELECT c.id, c.post_id AS postId, p.title AS postTitle, c.body, c.status,
              c.user_id AS userId, u.username, c.created_at AS createdAt, c.updated_at AS updatedAt,
              (SELECT COUNT(*) FROM community_reports r WHERE r.target_type = 'comment' AND r.target_id = c.id) AS reportCount
       FROM community_comments c
       JOIN community_posts p ON p.id = c.post_id
       JOIN users u ON u.id = c.user_id
       ORDER BY c.id DESC LIMIT 300`,
    )
    .all() as unknown as AdminCommunityCommentRow[];
  return rows.map((row) => ({ ...row }));
}

export interface AdminCommunityUserRow {
  id: number;
  username: string;
  role: string;
  pro: boolean;
  restrictionStatus: string;
  restrictionReason: string;
  postCount: number;
  commentCount: number;
  reportCount: number;
  createdAt: string;
}

/** User moderation list scoped to collector community participation, never private messages. */
export function listCommunityUsersAdmin(actor: AuthUser, db: DatabaseSync = getDb()): AdminCommunityUserRow[] {
  assertAdmin(actor);
  const rows = db
    .prepare(
      `SELECT u.id, u.username, COALESCE(u.role, 'member') AS role, COALESCE(u.pro, 0) AS pro,
              COALESCE(r.status, 'unrestricted') AS restrictionStatus,
              COALESCE(r.reason, '') AS restrictionReason,
              (SELECT COUNT(*) FROM community_posts p WHERE p.user_id = u.id) AS postCount,
              (SELECT COUNT(*) FROM community_comments c WHERE c.user_id = u.id) AS commentCount,
              (SELECT COUNT(*) FROM community_reports cr WHERE cr.target_type = 'user' AND cr.target_id = u.id) AS reportCount,
              u.created_at AS createdAt
       FROM users u LEFT JOIN community_user_restrictions r ON r.user_id = u.id
       WHERE EXISTS (SELECT 1 FROM community_posts p WHERE p.user_id = u.id)
          OR EXISTS (SELECT 1 FROM community_comments c WHERE c.user_id = u.id)
          OR EXISTS (SELECT 1 FROM community_reports cr WHERE cr.target_type = 'user' AND cr.target_id = u.id)
          OR r.user_id IS NOT NULL
       ORDER BY u.username COLLATE NOCASE ASC LIMIT 300`,
    )
    .all() as Array<Omit<AdminCommunityUserRow, "pro"> & { pro: number }>;
  return rows.map((row) => ({ ...row, pro: row.pro === 1 }));
}

export function setReportStatus(
  actor: AuthUser,
  reportId: number,
  status: "open" | "under_review" | "resolved" | "dismissed",
  db: DatabaseSync = getDb(),
): void {
  assertAdmin(actor);
  const result = db
    .prepare(
      `UPDATE community_reports SET status = ?, assigned_to = ?,
              resolved_at = CASE WHEN ? IN ('resolved','dismissed') THEN datetime('now') ELSE resolved_at END
       WHERE id = ?`,
    )
    .run(status, actor.id, status, reportId);
  if (Number(result.changes) === 0) throw new Error("Report not found");
  auditAdminAction({ actor, action: `report_${status}`, entityType: "community_report", entityId: reportId });
}

export interface AdminCustomerRow {
  customerEmail: string;
  customerName: string;
  orderCount: number;
  totalMinor: number;
  currency: string;
  lastOrderAt: string;
}

export function listAdminCustomers(actor: AuthUser, db: DatabaseSync = getDb()): AdminCustomerRow[] {
  assertAdmin(actor);
  return db
    .prepare(
      `SELECT customer_email AS customerEmail, MAX(customer_name) AS customerName,
              COUNT(*) AS orderCount, SUM(total_minor) AS totalMinor, currency,
              MAX(created_at) AS lastOrderAt
       FROM shop_orders GROUP BY customer_email, currency ORDER BY lastOrderAt DESC LIMIT 200`,
    )
    .all() as unknown as AdminCustomerRow[];
}

const productEditSchema = z.object({
  title: z.string().min(3).max(240).optional(),
  description: z.string().max(50_000).optional(),
  scale: z.string().max(60).nullable().optional(),
  manufacturer: z.string().max(160).nullable().optional(),
  brand: z.string().max(160).nullable().optional(),
  categoryId: z.number().int().positive().nullable().optional(),
  verificationNotes: z.string().max(4000).optional(),
});

/** Admin product detail edit. Scale/manufacturer remain blank when unverified — never inferred. */
export function updateProductDetails(
  actor: AuthUser,
  productId: number,
  input: z.input<typeof productEditSchema>,
  db: DatabaseSync = getDb(),
): void {
  assertAdmin(actor);
  const parsedInput = productEditSchema.parse(input);
  const parsed = {
    ...parsedInput,
    description: parsedInput.description === undefined ? undefined : sanitizeSupplierDescription(parsedInput.description),
  };
  assertCustomerSafeText(parsed.title, "product title");
  assertCustomerSafeText(parsed.description, "product description");
  assertCustomerSafeText(parsed.scale, "product scale");
  assertCustomerSafeText(parsed.manufacturer, "product manufacturer");
  assertCustomerSafeText(parsed.brand, "product brand");
  const existing = db.prepare("SELECT id FROM shop_products WHERE id = ?").get(productId);
  if (!existing) throw new Error("Product not found");
  const assignments: string[] = [];
  const params: Array<string | number | null> = [];
  for (const [key, column] of [
    ["title", "title"],
    ["description", "description"],
    ["scale", "scale"],
    ["manufacturer", "manufacturer"],
    ["brand", "brand"],
    ["categoryId", "category_id"],
    ["verificationNotes", "verification_notes"],
  ] as const) {
    if (parsed[key as keyof typeof parsed] !== undefined) {
      assignments.push(`${column} = ?`);
      params.push(parsed[key as keyof typeof parsed] as string | number | null);
    }
  }
  if (assignments.length === 0) throw new Error("No product fields supplied");
  assignments.push("updated_at = datetime('now')", "updated_by = ?");
  params.push(actor.id, productId);
  db.prepare(`UPDATE shop_products SET ${assignments.join(", ")} WHERE id = ?`).run(...params);
  auditAdminAction({ actor, action: "product_details_update", entityType: "shop_product", entityId: productId, details: { fields: assignments.length - 2 } });
}

const imageSchema = z.object({
  url: z
    .string()
    .max(2000)
    .refine((value) => structuralPublicUrlIssue(value) === null, {
      message: "Image must be a safe authorized HTTPS URL or an admin-uploaded /uploads/products path",
    }),
  alt: z.string().max(300).default(""),
  sortOrder: z.number().int().min(0).max(1000).default(0),
  isPrimary: z.boolean().default(false),
  sourceType: z.enum(["manual", "api", "supplier_provided", "licensed", "owned"]).default("manual"),
  sourceUrl: z.string().max(2000).nullable().optional(),
  rightsStatus: z.enum(["unverified", "approved", "licensed", "supplier_provided", "owned", "rejected"]).default("unverified"),
});

function unpublishProductForImageRights(productId: number, actor: AuthUser, db: DatabaseSync, reason: string): void {
  const result = db
    .prepare("UPDATE shop_products SET status = 'unpublished', updated_by = ?, updated_at = datetime('now') WHERE id = ? AND status = 'published'")
    .run(actor.id, productId);
  if (Number(result.changes) > 0) {
    auditAdminAction({
      actor,
      action: "product_auto_unpublished_image_rights",
      entityType: "shop_product",
      entityId: productId,
      details: { reason },
      db,
    });
  }
}

const variantEditSchema = z.object({
  variantId: z.number().int().positive().optional(),
  sku: requiredSingleLineString(1, 120),
  name: requiredSingleLineString(1, 160),
  supplierVariantId: singleLineString(160).optional().nullable(),
  stockStatus: z.enum(["unknown", "in_stock", "out_of_stock", "limited", "preorder"]),
  isActive: z.boolean().default(true),
});

/** Add or correct a real supplier variant. No placeholder/default variants are created. */
export function upsertProductVariant(
  actor: AuthUser,
  productId: number,
  input: z.input<typeof variantEditSchema>,
  db: DatabaseSync = getDb(),
): { variantId: number } {
  assertAdmin(actor);
  const parsed = variantEditSchema.parse(input);
  const supplierVariantIdNormalized = parsed.supplierVariantId?.trim().toLowerCase() ?? "";
  if (supplierVariantIdNormalized && parsed.sku.trim().toLowerCase()=== supplierVariantIdNormalized) {
    throw new Error("The public SKU must be an independent FragForge identifier, not the supplier variant identifier");
  }
  assertCustomerSafeText(parsed.sku, "variant SKU");
  assertCustomerSafeText(parsed.name, "variant name");
  const product = db.prepare("SELECT id FROM shop_products WHERE id = ?").get(productId);
  if (!product) throw new Error("Product not found");
  if (parsed.variantId) {
    const result = db
      .prepare(
        `UPDATE shop_product_variants
         SET sku = ?, name = ?, supplier_variant_id = ?, stock_status = ?, is_active = ?, updated_at = datetime('now')
         WHERE id = ? AND product_id = ?`,
      )
      .run(
        parsed.sku,
        parsed.name,
        parsed.supplierVariantId || null,
        parsed.stockStatus,
        parsed.isActive ? 1 : 0,
        parsed.variantId,
        productId,
      );
    if (Number(result.changes) === 0) throw new Error("Variant not found for this product");
    auditAdminAction({ actor, action: "product_variant_update", entityType: "shop_product_variant", entityId: parsed.variantId });
    return { variantId: parsed.variantId };
  }
  const result = db
    .prepare(
      `INSERT INTO shop_product_variants (product_id, sku, name, supplier_variant_id, attributes_json, stock_status, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, '{}', ?, ?, datetime('now'), datetime('now'))`,
    )
    .run(productId, parsed.sku, parsed.name, parsed.supplierVariantId || null, parsed.stockStatus, parsed.isActive ? 1 : 0);
  const variantId = Number(result.lastInsertRowid);
  auditAdminAction({ actor, action: "product_variant_create", entityType: "shop_product_variant", entityId: variantId });
  return { variantId };
}

const specificationEditSchema = z.object({
  specificationId: z.number().int().positive().optional(),
  name: requiredSingleLineString(1, 120),
  value: z.string().min(1).max(1000),
  sortOrder: z.number().int().min(0).max(10000).default(0),
});

/** Add or correct one verified specification; blank speculative facts are rejected. */
export function upsertProductSpecification(
  actor: AuthUser,
  productId: number,
  input: z.input<typeof specificationEditSchema>,
  db: DatabaseSync = getDb(),
): { specificationId: number } {
  assertAdmin(actor);
  const parsed = specificationEditSchema.parse(input);
  assertCustomerSafeText(parsed.name, "specification name");
  assertCustomerSafeText(parsed.value, "specification value");
  const product = db.prepare("SELECT id FROM shop_products WHERE id = ?").get(productId);
  if (!product) throw new Error("Product not found");
  if (parsed.specificationId) {
    const result = db
      .prepare(
        `UPDATE shop_product_specifications SET name = ?, value = ?, sort_order = ? WHERE id = ? AND product_id = ?`,
      )
      .run(parsed.name, parsed.value, parsed.sortOrder, parsed.specificationId, productId);
    if (Number(result.changes) === 0) throw new Error("Specification not found for this product");
    auditAdminAction({ actor, action: "product_specification_update", entityType: "shop_product_specification", entityId: parsed.specificationId });
    return { specificationId: parsed.specificationId };
  }
  const result = db
    .prepare("INSERT INTO shop_product_specifications (product_id, name, value, sort_order) VALUES (?, ?, ?, ?)")
    .run(productId, parsed.name, parsed.value, parsed.sortOrder);
  const specificationId = Number(result.lastInsertRowid);
  auditAdminAction({ actor, action: "product_specification_create", entityType: "shop_product_specification", entityId: specificationId });
  return { specificationId };
}

export function addProductImage(
  actor: AuthUser,
  productId: number,
  input: z.input<typeof imageSchema>,
  db: DatabaseSync = getDb(),
): number {
  assertAdmin(actor);
  const parsed = imageSchema.parse(input);
  assertCustomerSafeText(parsed.alt, "image alt text");
  const existing = db.prepare("SELECT id FROM shop_products WHERE id = ?").get(productId);
  if (!existing) throw new Error("Product not found");
  if (parsed.isPrimary) {
    db.prepare("UPDATE shop_product_images SET is_primary = 0 WHERE product_id = ?").run(productId);
  }
  const result = db
    .prepare(
      `INSERT INTO shop_product_images (product_id, url, alt, sort_order, is_primary, source_type, source_url, rights_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      productId,
      parsed.url,
      parsed.alt,
      parsed.sortOrder,
      parsed.isPrimary ? 1 : 0,
      parsed.sourceType,
      parsed.sourceUrl ?? null,
      parsed.rightsStatus,
    );
  auditAdminAction({ actor, action: "product_image_add", entityType: "shop_product", entityId: productId });
  if (["unverified", "rejected"].includes(parsed.rightsStatus)) {
    unpublishProductForImageRights(productId, actor, db, `new image rights status ${parsed.rightsStatus}`);
  }
  return Number(result.lastInsertRowid);
}

export function updateProductImageRights(
  actor: AuthUser,
  imageId: number,
  rightsStatus: "unverified" | "approved" | "licensed" | "supplier_provided" | "owned" | "rejected",
  db: DatabaseSync = getDb(),
): void {
  assertAdmin(actor);
  const image = db.prepare("SELECT product_id, url FROM shop_product_images WHERE id = ?").get(imageId) as
    | { product_id: number; url: string }
    | undefined;
  const result = db.prepare("UPDATE shop_product_images SET rights_status = ? WHERE id = ?").run(rightsStatus, imageId);
  if (Number(result.changes) === 0) throw new Error("Image not found");
  auditAdminAction({ actor, action: "product_image_rights", entityType: "shop_product_image", entityId: imageId, details: { rightsStatus } });
  if (image && rightsStatus === "rejected") {
    removeLocalProductImageFileIfUnreferenced({ url: image.url, exceptImageId: imageId, db });
  }
  if (image && ["unverified", "rejected"].includes(rightsStatus)) {
    unpublishProductForImageRights(image.product_id, actor, db, `image rights changed to ${rightsStatus}`);
  }
}

export function deleteProductImage(actor: AuthUser, imageId: number, db: DatabaseSync = getDb()): void {
  assertAdmin(actor);
  const image = db.prepare("SELECT product_id, url FROM shop_product_images WHERE id = ?").get(imageId) as
    | { product_id: number; url: string }
    | undefined;
  const result = db.prepare("DELETE FROM shop_product_images WHERE id = ?").run(imageId);
  if (Number(result.changes) === 0) throw new Error("Image not found");
  auditAdminAction({ actor, action: "product_image_delete", entityType: "shop_product_image", entityId: imageId });
  if (image) {
    removeLocalProductImageFileIfUnreferenced({ url: image.url, db });
    const remaining = db
      .prepare(
        "SELECT COUNT(*) AS count FROM shop_product_images WHERE product_id = ? AND rights_status IN ('approved','licensed','supplier_provided','owned')",
      )
      .get(image.product_id) as { count: number };
    if (Number(remaining.count) === 0) {
      unpublishProductForImageRights(image.product_id, actor, db, "no rights-verified images remain");
    }
  }
}
