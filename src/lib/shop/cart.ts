import "server-only";

import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { getDb } from "../db";
import { getPublishedProductById } from "./catalog";
import { activeSellingCurrency, latestPublicPrice, selectSupplyForProduct } from "./pricing";
import type { PublicCartDTO, PublicCartLineDTO, PublicProductDTO } from "./types";

export function createCartToken(): string {
  return randomBytes(32).toString("hex");
}

interface CartRow {
  id: number;
  token: string;
  user_id: number | null;
  currency: string;
  status: string;
}

function activeCartByToken(db: DatabaseSync, token: string): CartRow | undefined {
  return db
    .prepare("SELECT id, token, user_id, currency, status FROM shop_carts WHERE token = ? AND status = 'active'")
    .get(token) as CartRow | undefined;
}


function canonicalCartCurrency(db: DatabaseSync, fallback = "USD"): string {
  return activeSellingCurrency(db) ?? fallback;
}

function synchronizeCartCurrency(db: DatabaseSync, cart: CartRow): CartRow {
  const canonical = canonicalCartCurrency(db, cart.currency);
  if (cart.currency !== canonical) {
    // Cart rows contain only product/variant/quantity, not monetary amounts.
    // Updating the row therefore cannot rewrite a customer's agreed price; it
    // merely keeps the cart in the one canonical selling currency used by live
    // server-side pricing. Final checkout still recalculates every amount.
    db.prepare("UPDATE shop_carts SET currency = ?, updated_at = datetime('now') WHERE id = ?").run(canonical, cart.id);
    return { ...cart, currency: canonical };
  }
  return cart;
}


/** Reads an existing active cart without creating database state for anonymous traffic. */
export function findActiveCart(options: {
  token?: string | null;
  userId?: number | null;
  db?: DatabaseSync;
}): CartRow | undefined {
  const db = options.db ?? getDb();
  if (options.userId) {
    const userCart = db
      .prepare("SELECT id, token, user_id, currency, status FROM shop_carts WHERE user_id = ? AND status = 'active' ORDER BY id DESC LIMIT 1")
      .get(options.userId) as CartRow | undefined;
    if (userCart) return userCart;
  }
  if (!options.token) return undefined;
  const tokenCart = activeCartByToken(db, options.token);
  if (!tokenCart) return undefined;
  if (tokenCart.user_id === null) return tokenCart;
  if (options.userId && tokenCart.user_id === options.userId) return tokenCart;
  return undefined;
}

export function getOrCreateCart(options: {
  token?: string | null;
  userId?: number | null;
  currency?: string;
  db?: DatabaseSync;
}): CartRow {
  const db = options.db ?? getDb();
  if (options.userId) {
    const userCart = db
      .prepare("SELECT id, token, user_id, currency, status FROM shop_carts WHERE user_id = ? AND status = 'active' ORDER BY id DESC LIMIT 1")
      .get(options.userId) as CartRow | undefined;
    if (userCart) {
      // Only an unowned anonymous cart (or a cart already belonging to this same
      // account) may merge. A cart owned by a different account is never moved.
      if (options.token && options.token !== userCart.token) {
        const source = activeCartByToken(db, options.token);
        if (source && (source.user_id === null || source.user_id === options.userId)) {
          mergeCarts(db, options.token, userCart.id);
        }
      }
      return synchronizeCartCurrency(db, userCart);
    }
  }

  let usableToken: string | null = null;
  if (options.token) {
    const existing = activeCartByToken(db, options.token);
    if (existing) {
      const canUseAnonymousCart = !options.userId && existing.user_id === null;
      const canUseOwnCart = Boolean(options.userId) && existing.user_id === options.userId;
      const canClaimUnownedCart = Boolean(options.userId) && existing.user_id === null;
      if (canUseAnonymousCart || canUseOwnCart) return synchronizeCartCurrency(db, existing);
      if (canClaimUnownedCart && typeof options.userId === "number") {
        db.prepare("UPDATE shop_carts SET user_id = ?, updated_at = datetime('now') WHERE id = ?").run(
          options.userId,
          existing.id,
        );
        existing.user_id = options.userId;
        return synchronizeCartCurrency(db, existing);
      }
      // A cart already owned by another account is not visible, transferred or
      // merged. Fall through and create a fresh opaque token for this browser.
    } else {
      const existingAnyState = db
        .prepare("SELECT status FROM shop_carts WHERE token = ?")
        .get(options.token) as { status: string } | undefined;
      // A converted/expired cart token must never be reused for a new cart: the
      // token column is globally unique and reusing it both violates that
      // constraint and could confuse idempotent checkout retries.
      if (!existingAnyState) usableToken = options.token;
    }
  }

  const token = usableToken ?? createCartToken();
  const result = db
    .prepare("INSERT INTO shop_carts (token, user_id, currency) VALUES (?, ?, ?)")
    .run(token, options.userId ?? null, canonicalCartCurrency(db, options.currency ?? "USD"));
  return {
    id: Number(result.lastInsertRowid),
    token,
    user_id: options.userId ?? null,
    currency: canonicalCartCurrency(db, options.currency ?? "USD"),
    status: "active",
  };
}

export function mergeCarts(db: DatabaseSync, sourceToken: string, targetCartId: number): void {
  const source = activeCartByToken(db, sourceToken);
  if (!source || source.id === targetCartId) return;
  const target = db
    .prepare("SELECT user_id FROM shop_carts WHERE id = ? AND status = 'active'")
    .get(targetCartId) as { user_id: number | null } | undefined;
  if (!target) return;
  if (source.user_id !== null && target.user_id !== null && source.user_id !== target.user_id) {
    throw new Error("Cannot merge carts owned by different accounts");
  }
  const rows = db
    .prepare("SELECT product_id, variant_id, quantity FROM shop_cart_items WHERE cart_id = ?")
    .all(source.id) as Array<{ product_id: number; variant_id: number | null; quantity: number }>;
  const findExisting = db.prepare(
    `SELECT id FROM shop_cart_items
     WHERE cart_id = ? AND product_id = ?
       AND ((variant_id IS NULL AND ? IS NULL) OR variant_id = ?)
     LIMIT 1`,
  );
  const incrementExisting = db.prepare(
    "UPDATE shop_cart_items SET quantity = MIN(quantity + ?, 99), updated_at = datetime('now') WHERE id = ?",
  );
  const insertItem = db.prepare(
    "INSERT INTO shop_cart_items (cart_id, product_id, variant_id, quantity) VALUES (?, ?, ?, ?)",
  );
  for (const row of rows) {
    // SQLite UNIQUE constraints treat NULL variant_id values as distinct, so an
    // ON CONFLICT(cart_id,product_id,variant_id) upsert cannot deduplicate the
    // ordinary no-variant case. Match NULL explicitly instead.
    const existing = findExisting.get(targetCartId, row.product_id, row.variant_id, row.variant_id) as
      | { id: number }
      | undefined;
    if (existing) incrementExisting.run(row.quantity, existing.id);
    else insertItem.run(targetCartId, row.product_id, row.variant_id, row.quantity);
  }
  db.prepare("UPDATE shop_carts SET status = 'converted', updated_at = datetime('now') WHERE id = ?").run(source.id);
}

function exactSupplyAvailability(
  db: DatabaseSync,
  productId: number,
  variantId: number | null,
): { availability_state: string; stock_quantity: number | null } | undefined {
  // Keep cart truth aligned with checkout: exact variant rows win, generic
  // rows are only fallback, inactive suppliers and unverified facts never count.
  const row = selectSupplyForProduct(db, productId, variantId);
  return row ? { availability_state: row.availability_state, stock_quantity: row.stock_quantity } : undefined;
}

function assertPurchasable(db: DatabaseSync, productId: number, variantId: number | null, requireVariant = true, validateSupply = true): void {
  const product = db
    .prepare(
      "SELECT id FROM shop_products WHERE id = ? AND status = 'published' AND content_rights_status IN ('approved','licensed','supplier_provided')",
    )
    .get(productId);
  if (!product) throw new Error("Product is not publicly available");
  const variantCount = db
    .prepare("SELECT COUNT(*) AS count FROM shop_product_variants WHERE product_id = ? AND is_active = 1")
    .get(productId) as { count: number };
  if (!variantId) {
    if (requireVariant && Number(variantCount.count) > 0) throw new Error("Product variant is required");
    if (!latestPublicPrice(productId, null, db)) {
      throw new Error("Product pricing is not currently publicly available");
    }
    if (validateSupply && !["available", "low_stock"].includes(exactSupplyAvailability(db, productId, null)?.availability_state ?? "unknown")) {
      throw new Error("Product availability is not currently verified");
    }
    return;
  }
  const variant = db
    .prepare("SELECT id, stock_status FROM shop_product_variants WHERE id = ? AND product_id = ? AND is_active = 1")
    .get(variantId, productId) as { id: number; stock_status: string } | undefined;
  if (!variant) throw new Error("Product variant is not available");
  if (variant.stock_status === "out_of_stock") {
    throw new Error("Product variant is out of stock");
  }
  if (!latestPublicPrice(productId, variantId, db)) {
    throw new Error("Product pricing is not currently publicly available");
  }
  if (validateSupply && !["available", "low_stock"].includes(exactSupplyAvailability(db, productId, variantId)?.availability_state ?? "unknown")) {
    throw new Error("Selected variant availability is not currently verified");
  }
}

export function addCartItem(options: {
  cartId: number;
  productId: number;
  variantId?: number | null;
  quantity: number;
  db?: DatabaseSync;
}): void {
  const db = options.db ?? getDb();
  if (!Number.isSafeInteger(options.quantity) || options.quantity < 1 || options.quantity > 99) {
    throw new Error("Quantity must be between 1 and 99");
  }
  const variantId = options.variantId ?? null;
  assertPurchasable(db, options.productId, variantId);
  const existing = db
    .prepare(
      `SELECT id, quantity FROM shop_cart_items
       WHERE cart_id = ? AND product_id = ?
         AND ((variant_id IS NULL AND ? IS NULL) OR variant_id = ?)
       LIMIT 1`,
    )
    .get(options.cartId, options.productId, variantId, variantId) as
    | { id: number; quantity: number }
    | undefined;
  const exactSupply = exactSupplyAvailability(db, options.productId, variantId);
  const resultingQuantity = Math.min((existing?.quantity ?? 0) + options.quantity, 99);
  if (exactSupply?.stock_quantity !== null && exactSupply?.stock_quantity !== undefined && resultingQuantity > exactSupply.stock_quantity) {
    throw new Error("Insufficient verified supplier stock for the requested quantity");
  }
  if (existing) {
    db.prepare(
      "UPDATE shop_cart_items SET quantity = ?, updated_at = datetime('now') WHERE id = ?",
    ).run(resultingQuantity, existing.id);
  } else {
    db.prepare(
      "INSERT INTO shop_cart_items (cart_id, product_id, variant_id, quantity) VALUES (?, ?, ?, ?)",
    ).run(options.cartId, options.productId, variantId, options.quantity);
  }
  db.prepare("UPDATE shop_carts SET updated_at = datetime('now') WHERE id = ?").run(options.cartId);
}

export function setCartItemQuantity(options: {
  cartId: number;
  itemId: number;
  quantity: number;
  db?: DatabaseSync;
}): void {
  const db = options.db ?? getDb();
  if (options.quantity <= 0) {
    db.prepare("DELETE FROM shop_cart_items WHERE id = ? AND cart_id = ?").run(options.itemId, options.cartId);
  } else {
    if (!Number.isSafeInteger(options.quantity) || options.quantity > 99) throw new Error("Invalid quantity");
    db.prepare(
      "UPDATE shop_cart_items SET quantity = ?, updated_at = datetime('now') WHERE id = ? AND cart_id = ?",
    ).run(options.quantity, options.itemId, options.cartId);
  }
}

export function clearCart(cartId: number, db: DatabaseSync = getDb()): void {
  db.prepare("DELETE FROM shop_cart_items WHERE cart_id = ?").run(cartId);
  db.prepare("UPDATE shop_carts SET updated_at = datetime('now') WHERE id = ?").run(cartId);
}

/** Public cart DTO: only final customer selling prices, never supplier economics. */
export function getCartDTO(cartId: number, db: DatabaseSync = getDb()): PublicCartDTO {
  const cart = db
    .prepare("SELECT id, currency FROM shop_carts WHERE id = ? AND status = 'active'")
    .get(cartId) as { id: number; currency: string } | undefined;
  if (!cart) throw new Error("Cart not found");
  const rows = db
    .prepare(
      `SELECT i.id, i.product_id, i.variant_id, i.quantity, p.slug, p.title, p.status AS product_status,
              p.content_rights_status, p.authenticity_status, v.name AS variant_name, v.stock_status, v.is_active AS variant_active,
              (SELECT img.url FROM shop_product_images img WHERE img.product_id = p.id
               AND img.rights_status IN ('approved','licensed','supplier_provided','owned')
               ORDER BY img.is_primary DESC, img.sort_order ASC, img.id ASC LIMIT 1) AS image_url
       FROM shop_cart_items i
       LEFT JOIN shop_products p ON p.id = i.product_id
       LEFT JOIN shop_product_variants v ON v.id = i.variant_id
       WHERE i.cart_id = ?
       ORDER BY i.id ASC`,
    )
    .all(cartId) as Array<{
    id: number;
    product_id: number;
    variant_id: number | null;
    quantity: number;
    slug: string | null;
    title: string | null;
    product_status: string | null;
    content_rights_status: string | null;
    authenticity_status: string | null;
    variant_name: string | null;
    stock_status: string | null;
    variant_active: number | null;
    image_url: string | null;
  }>;

  const items: PublicCartLineDTO[] = [];
  const unavailableItems: PublicCartDTO["unavailableItems"] = [];
  for (const row of rows) {
    const title = row.title ?? "Unavailable product";
    const markUnavailable = (reason: string) => {
      unavailableItems.push({
        cartItemId: row.id,
        productId: row.product_id,
        productTitle: title,
        variantId: row.variant_id,
        quantity: row.quantity,
        reason,
      });
    };
    if (!row.slug || row.product_status !== "published") {
      markUnavailable("This product is no longer published. Remove it before checkout.");
      continue;
    }
    if (!["approved", "licensed", "supplier_provided"].includes(row.content_rights_status ?? "")) {
      markUnavailable("Content rights are no longer verified. Remove it before checkout.");
      continue;
    }
    if (!["genuine_evidence", "licensed", "not_applicable"].includes(row.authenticity_status ?? "")) {
      markUnavailable("Authenticity/licensing review is no longer valid. Remove it before checkout.");
      continue;
    }
    if (row.variant_id && (!row.variant_name || row.variant_active !== 1)) {
      markUnavailable("The selected variant is no longer active. Remove it before checkout.");
      continue;
    }
    if (row.variant_id && row.stock_status === "out_of_stock") {
      markUnavailable("The selected variant is out of stock. Remove it before checkout.");
      continue;
    }
    const exactSupply = exactSupplyAvailability(db, row.product_id, row.variant_id);
    if (!exactSupply || !["available", "low_stock"].includes(exactSupply.availability_state)) {
      markUnavailable("Verified supplier availability for this exact selection is unavailable. Remove it before checkout.");
      continue;
    }
    if (exactSupply.stock_quantity !== null && exactSupply.stock_quantity < row.quantity) {
      markUnavailable("Verified supplier stock is lower than the cart quantity. Reduce quantity or remove it before checkout.");
      continue;
    }

    let storedPrice: { amountMinor: number; currency: string } | null = null;
    try {
      storedPrice = latestPublicPrice(row.product_id, row.variant_id, db);
    } catch {
      storedPrice = null;
    }
    if (!storedPrice) {
      markUnavailable("A current verified selling price is unavailable. Remove it before checkout.");
      continue;
    }
    try {
      if (storedPrice.currency !== cart.currency) {
        markUnavailable("The cart currency no longer matches the canonical selling currency. Refresh the cart before checkout.");
        continue;
      }
      const unitAmountMinor = storedPrice.amountMinor;
      const lineTotal = unitAmountMinor * row.quantity;
      items.push({
        id: row.id,
        productId: row.product_id,
        productSlug: row.slug,
        productTitle: title,
        variantId: row.variant_id,
        variantName: row.variant_name,
        imageUrl: row.image_url,
        quantity: row.quantity,
        unitPrice: { amountMinor: unitAmountMinor, currency: cart.currency },
        lineTotal: { amountMinor: lineTotal, currency: cart.currency },
      });
    } catch {
      markUnavailable("Currency conversion is not currently configured. Remove it or choose a supported currency before checkout.");
    }
  }
  const subtotal = items.reduce((sum, item) => sum + item.lineTotal.amountMinor, 0);
  return {
    id: cart.id,
    currency: cart.currency,
    items,
    unavailableItems,
    subtotal: { amountMinor: subtotal, currency: cart.currency },
  };
}

interface ShopOwnerOptions {
  userId?: number | null;
  anonymousToken?: string | null;
  db?: DatabaseSync;
}

function ownerKey(options: ShopOwnerOptions): { column: "user_id" | "anonymous_token"; value: number | string } {
  if (options.userId) return { column: "user_id", value: options.userId };
  if (options.anonymousToken) return { column: "anonymous_token", value: options.anonymousToken };
  throw new Error("Shop owner required");
}

/** Account-owned rows must never remain addressable by a pre-login anonymous token. */
function ownerValues(options: ShopOwnerOptions): { userId: number | null; anonymousToken: string | null } {
  ownerKey(options);
  if (options.userId) return { userId: options.userId, anonymousToken: null };
  return { userId: null, anonymousToken: options.anonymousToken ?? null };
}

function productsForOwnerTable(
  table: "shop_wishlist_items" | "shop_compare_items",
  options: ShopOwnerOptions & { limit?: number },
): PublicProductDTO[] {
  const db = options.db ?? getDb();
  const owner = ownerKey(options);
  const rows = db
    .prepare(
      `SELECT product_id FROM ${table}
       WHERE ${owner.column} = ?
       ORDER BY id DESC LIMIT ?`,
    )
    .all(owner.value, Math.min(Math.max(options.limit ?? 50, 1), 100)) as Array<{ product_id: number }>;
  return rows
    .map((row) => getPublishedProductById(row.product_id, db))
    .filter((product): product is PublicProductDTO => Boolean(product));
}

export function saveWishlistItem(options: ShopOwnerOptions & { productId: number }): void {
  const db = options.db ?? getDb();
  ownerKey(options);
  assertPurchasable(db, options.productId, null, false, false);
  const owner = ownerValues(options);
  db.prepare(
    `INSERT OR IGNORE INTO shop_wishlist_items (user_id, anonymous_token, product_id) VALUES (?, ?, ?)`,
  ).run(owner.userId, owner.anonymousToken, options.productId);
}

export function removeWishlistItem(options: ShopOwnerOptions & { productId: number }): void {
  const db = options.db ?? getDb();
  const owner = ownerKey(options);
  db.prepare(`DELETE FROM shop_wishlist_items WHERE ${owner.column} = ? AND product_id = ?`).run(
    owner.value,
    options.productId,
  );
}

export function listWishlistProducts(options: ShopOwnerOptions & { limit?: number }): PublicProductDTO[] {
  return productsForOwnerTable("shop_wishlist_items", options);
}

export function recordRecentlyViewed(options: ShopOwnerOptions & { productId: number }): void {
  const db = options.db ?? getDb();
  try {
    ownerKey(options);
    assertPurchasable(db, options.productId, null, false, false);
  } catch {
    return;
  }
  const writeOwner = ownerValues(options);
  db.prepare(
    "INSERT INTO shop_recently_viewed (user_id, anonymous_token, product_id) VALUES (?, ?, ?)",
  ).run(writeOwner.userId, writeOwner.anonymousToken, options.productId);
  const owner = ownerKey(options);
  db.prepare(
    `DELETE FROM shop_recently_viewed
     WHERE ${owner.column} = ? AND id NOT IN (
       SELECT id FROM shop_recently_viewed WHERE ${owner.column} = ? ORDER BY viewed_at DESC, id DESC LIMIT 100
     )`,
  ).run(owner.value, owner.value);
}

export function listRecentlyViewedProducts(options: ShopOwnerOptions & { limit?: number }): PublicProductDTO[] {
  const db = options.db ?? getDb();
  const owner = ownerKey(options);
  const rows = db
    .prepare(
      `SELECT product_id, MAX(viewed_at) AS latest_viewed_at
       FROM shop_recently_viewed
       WHERE ${owner.column} = ?
       GROUP BY product_id
       ORDER BY latest_viewed_at DESC
       LIMIT ?`,
    )
    .all(owner.value, Math.min(Math.max(options.limit ?? 12, 1), 50)) as Array<{ product_id: number }>;
  return rows
    .map((row) => getPublishedProductById(row.product_id, db))
    .filter((product): product is PublicProductDTO => Boolean(product));
}

export function saveCompareItem(options: ShopOwnerOptions & { productId: number }): void {
  const db = options.db ?? getDb();
  ownerKey(options);
  assertPurchasable(db, options.productId, null, false, false);
  const owner = ownerValues(options);
  db.prepare(
    "INSERT OR IGNORE INTO shop_compare_items (user_id, anonymous_token, product_id) VALUES (?, ?, ?)",
  ).run(owner.userId, owner.anonymousToken, options.productId);
}

export function removeCompareItem(options: ShopOwnerOptions & { productId: number }): void {
  const db = options.db ?? getDb();
  const owner = ownerKey(options);
  db.prepare(`DELETE FROM shop_compare_items WHERE ${owner.column} = ? AND product_id = ?`).run(
    owner.value,
    options.productId,
  );
}

export function listCompareProducts(options: ShopOwnerOptions & { limit?: number }): PublicProductDTO[] {
  return productsForOwnerTable("shop_compare_items", { ...options, limit: options.limit ?? 4 });
}

/** Merges anonymous wishlist/compare/history state after sign-in without duplicating rows. */
export function mergeAnonymousShopState(userId: number, anonymousToken: string, db: DatabaseSync = getDb()): void {
  db.prepare(
    "UPDATE OR IGNORE shop_wishlist_items SET user_id = ?, anonymous_token = NULL WHERE anonymous_token = ?",
  ).run(userId, anonymousToken);
  db.prepare("DELETE FROM shop_wishlist_items WHERE anonymous_token = ?").run(anonymousToken);
  db.prepare(
    "UPDATE OR IGNORE shop_compare_items SET user_id = ?, anonymous_token = NULL WHERE anonymous_token = ?",
  ).run(userId, anonymousToken);
  db.prepare("DELETE FROM shop_compare_items WHERE anonymous_token = ?").run(anonymousToken);
  db.prepare("UPDATE shop_recently_viewed SET user_id = ?, anonymous_token = NULL WHERE anonymous_token = ?").run(
    userId,
    anonymousToken,
  );
}
