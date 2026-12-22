import "server-only";

import type { DatabaseSync } from "node:sqlite";

interface Migration {
  version: number;
  name: string;
  sql: string;
}

/**
 * Additive commerce/content schema. Existing community tables are intentionally
 * untouched; every shop table is created by versioned migrations instead of
 * indefinite best-effort ALTER TABLE blocks.
 */
const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: "commerce-foundation",
    sql: `
      CREATE TABLE IF NOT EXISTS admin_users (
        user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        granted_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        source TEXT NOT NULL DEFAULT 'manual',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS shop_categories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        slug TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        parent_id INTEGER REFERENCES shop_categories(id) ON DELETE SET NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS shop_products (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        slug TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        category_id INTEGER REFERENCES shop_categories(id) ON DELETE SET NULL,
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending_approval','approved','published','unpublished','rejected')),
        scale TEXT,
        manufacturer TEXT,
        brand TEXT,
        content_rights_status TEXT NOT NULL DEFAULT 'unverified' CHECK (content_rights_status IN ('unverified','approved','licensed','supplier_provided','rejected')),
        authenticity_status TEXT NOT NULL DEFAULT 'unverified' CHECK (authenticity_status IN ('unverified','genuine_evidence','licensed','not_applicable','rejected')),
        authenticity_notes TEXT NOT NULL DEFAULT '',
        verification_notes TEXT NOT NULL DEFAULT '',
        verified_at TEXT,
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        published_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_shop_products_status ON shop_products (status, published_at);
      CREATE INDEX IF NOT EXISTS idx_shop_products_category ON shop_products (category_id, status);

      CREATE TABLE IF NOT EXISTS shop_product_images (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id INTEGER NOT NULL REFERENCES shop_products(id) ON DELETE CASCADE,
        url TEXT NOT NULL,
        alt TEXT NOT NULL DEFAULT '',
        sort_order INTEGER NOT NULL DEFAULT 0,
        is_primary INTEGER NOT NULL DEFAULT 0,
        source_type TEXT NOT NULL DEFAULT 'manual' CHECK (source_type IN ('manual','api','supplier_provided','licensed','owned')),
        source_url TEXT,
        rights_status TEXT NOT NULL DEFAULT 'unverified' CHECK (rights_status IN ('unverified','approved','licensed','supplier_provided','owned','rejected')),
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_shop_product_images ON shop_product_images (product_id, sort_order);

      CREATE TABLE IF NOT EXISTS shop_product_variants (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id INTEGER NOT NULL REFERENCES shop_products(id) ON DELETE CASCADE,
        sku TEXT NOT NULL UNIQUE,
        supplier_variant_id TEXT,
        name TEXT NOT NULL,
        attributes_json TEXT NOT NULL DEFAULT '{}',
        stock_status TEXT NOT NULL DEFAULT 'unknown' CHECK (stock_status IN ('unknown','in_stock','out_of_stock','limited','preorder')),
        is_active INTEGER NOT NULL DEFAULT 1,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_shop_variants_product ON shop_product_variants (product_id, is_active, sort_order);

      CREATE TABLE IF NOT EXISTS shop_product_specifications (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id INTEGER NOT NULL REFERENCES shop_products(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        value TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        is_public INTEGER NOT NULL DEFAULT 1,
        UNIQUE (product_id, name)
      );

      CREATE TABLE IF NOT EXISTS shop_suppliers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        supplier_type TEXT NOT NULL DEFAULT 'manual' CHECK (supplier_type IN ('manual','aliexpress','other')),
        url TEXT,
        notes TEXT NOT NULL DEFAULT '',
        is_active INTEGER NOT NULL DEFAULT 1,
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- PRIVATE admin-only supply/cost data. Never select this table into public DTOs.
      CREATE TABLE IF NOT EXISTS shop_product_supply (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id INTEGER NOT NULL REFERENCES shop_products(id) ON DELETE CASCADE,
        variant_id INTEGER REFERENCES shop_product_variants(id) ON DELETE CASCADE,
        supplier_id INTEGER NOT NULL REFERENCES shop_suppliers(id) ON DELETE RESTRICT,
        supplier_product_url TEXT NOT NULL,
        supplier_item_id TEXT,
        supplier_variant_id TEXT,
        cost_minor INTEGER NOT NULL CHECK (cost_minor >= 0),
        shipping_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (shipping_cost_minor >= 0),
        other_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK (other_cost_minor >= 0),
        cost_currency TEXT NOT NULL,
        availability_state TEXT NOT NULL DEFAULT 'unknown' CHECK (availability_state IN ('unknown','available','low_stock','out_of_stock','discontinued')),
        stock_quantity INTEGER,
        ships_to_json TEXT NOT NULL DEFAULT '[]',
        delivery_min_days INTEGER,
        delivery_max_days INTEGER,
        verified_at TEXT,
        verification_notes TEXT NOT NULL DEFAULT '',
        raw_payload_json TEXT,
        last_checked_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (product_id, variant_id, supplier_id)
      );
      CREATE INDEX IF NOT EXISTS idx_shop_supply_product ON shop_product_supply (product_id, variant_id);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_shop_supply_unique_variant ON shop_product_supply (product_id, supplier_id, COALESCE(variant_id, 0));

      -- PRIVATE per-destination supplier shipping facts; absence means unverified/unsupported.
      CREATE TABLE IF NOT EXISTS shop_product_supply_destinations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        supply_id INTEGER NOT NULL REFERENCES shop_product_supply(id) ON DELETE CASCADE,
        country_code TEXT NOT NULL,
        shipping_cost_minor INTEGER CHECK (shipping_cost_minor >= 0),
        currency TEXT,
        delivery_min_days INTEGER,
        delivery_max_days INTEGER,
        verified_at TEXT,
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (supply_id, country_code)
      );
      CREATE INDEX IF NOT EXISTS idx_supply_destination ON shop_product_supply_destinations (country_code, supply_id);

      CREATE TABLE IF NOT EXISTS shop_pricing_rules (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id INTEGER REFERENCES shop_products(id) ON DELETE CASCADE,
        name TEXT NOT NULL DEFAULT '',
        priority INTEGER NOT NULL DEFAULT 0,
        profit_type TEXT NOT NULL CHECK (profit_type IN ('percentage','fixed','custom')),
        profit_percentage_bp INTEGER CHECK (profit_percentage_bp >= 0),
        fixed_profit_minor INTEGER CHECK (fixed_profit_minor >= 0),
        custom_price_minor INTEGER CHECK (custom_price_minor >= 0),
        minimum_profit_minor INTEGER NOT NULL DEFAULT 0 CHECK (minimum_profit_minor >= 0),
        rounding_increment_minor INTEGER NOT NULL DEFAULT 1 CHECK (rounding_increment_minor >= 1),
        rounding_mode TEXT NOT NULL DEFAULT 'nearest' CHECK (rounding_mode IN ('none','nearest','up','down')),
        target_currency TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_shop_pricing_rules ON shop_pricing_rules (active, product_id, priority);

      -- PRIVATE audit snapshots; they contain supplier costs and margins.
      CREATE TABLE IF NOT EXISTS shop_price_calculation_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id INTEGER NOT NULL REFERENCES shop_products(id) ON DELETE CASCADE,
        variant_id INTEGER REFERENCES shop_product_variants(id) ON DELETE SET NULL,
        supply_id INTEGER REFERENCES shop_product_supply(id) ON DELETE SET NULL,
        pricing_rule_id INTEGER REFERENCES shop_pricing_rules(id) ON DELETE SET NULL,
        supplier_cost_minor INTEGER NOT NULL,
        supplier_shipping_minor INTEGER NOT NULL,
        other_cost_minor INTEGER NOT NULL,
        cost_currency TEXT NOT NULL,
        target_currency TEXT NOT NULL,
        fx_rate TEXT NOT NULL DEFAULT '1',
        total_cost_minor INTEGER NOT NULL,
        selling_price_minor INTEGER NOT NULL,
        profit_minor INTEGER NOT NULL,
        margin_bp INTEGER NOT NULL,
        inputs_json TEXT NOT NULL,
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_shop_price_snapshots ON shop_price_calculation_snapshots (product_id, variant_id, id);

      CREATE TABLE IF NOT EXISTS shop_currencies (
        code TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        symbol TEXT NOT NULL DEFAULT '',
        minor_units INTEGER NOT NULL DEFAULT 2,
        is_active INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS shop_fx_rates (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        base_currency TEXT NOT NULL REFERENCES shop_currencies(code),
        target_currency TEXT NOT NULL REFERENCES shop_currencies(code),
        rate TEXT NOT NULL,
        source TEXT NOT NULL,
        fetched_at TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_shop_fx_rates ON shop_fx_rates (base_currency, target_currency, active, fetched_at);

      CREATE TABLE IF NOT EXISTS shop_shipping_zones (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        import_duty_notice TEXT NOT NULL DEFAULT '',
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS shop_shipping_zone_countries (
        zone_id INTEGER NOT NULL REFERENCES shop_shipping_zones(id) ON DELETE CASCADE,
        country_code TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (zone_id, country_code)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_shipping_country_zone ON shop_shipping_zone_countries (country_code);

      CREATE TABLE IF NOT EXISTS shop_shipping_rates (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        zone_id INTEGER NOT NULL REFERENCES shop_shipping_zones(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        min_delivery_days INTEGER,
        max_delivery_days INTEGER,
        price_minor INTEGER NOT NULL CHECK (price_minor >= 0),
        currency TEXT NOT NULL REFERENCES shop_currencies(code),
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS shop_carts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        token TEXT NOT NULL UNIQUE,
        user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        currency TEXT NOT NULL DEFAULT 'USD',
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','converted','abandoned')),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        expires_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_shop_carts_user ON shop_carts (user_id, status);

      CREATE TABLE IF NOT EXISTS shop_cart_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        cart_id INTEGER NOT NULL REFERENCES shop_carts(id) ON DELETE CASCADE,
        product_id INTEGER NOT NULL REFERENCES shop_products(id) ON DELETE CASCADE,
        variant_id INTEGER REFERENCES shop_product_variants(id) ON DELETE CASCADE,
        quantity INTEGER NOT NULL CHECK (quantity > 0),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (cart_id, product_id, variant_id)
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_cart_item_unique_variant ON shop_cart_items (cart_id, product_id, COALESCE(variant_id, 0));

      CREATE TABLE IF NOT EXISTS shop_wishlist_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        anonymous_token TEXT,
        product_id INTEGER NOT NULL REFERENCES shop_products(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        CHECK (user_id IS NOT NULL OR anonymous_token IS NOT NULL)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_wishlist_user_product ON shop_wishlist_items (user_id, product_id) WHERE user_id IS NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_wishlist_anon_product ON shop_wishlist_items (anonymous_token, product_id) WHERE anonymous_token IS NOT NULL;

      CREATE TABLE IF NOT EXISTS shop_recently_viewed (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        anonymous_token TEXT,
        product_id INTEGER NOT NULL REFERENCES shop_products(id) ON DELETE CASCADE,
        viewed_at TEXT NOT NULL DEFAULT (datetime('now')),
        CHECK (user_id IS NOT NULL OR anonymous_token IS NOT NULL)
      );
      CREATE INDEX IF NOT EXISTS idx_recent_user ON shop_recently_viewed (user_id, viewed_at);
      CREATE INDEX IF NOT EXISTS idx_recent_anon ON shop_recently_viewed (anonymous_token, viewed_at);

      CREATE TABLE IF NOT EXISTS shop_compare_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        anonymous_token TEXT,
        product_id INTEGER NOT NULL REFERENCES shop_products(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        CHECK (user_id IS NOT NULL OR anonymous_token IS NOT NULL)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_compare_user_product ON shop_compare_items (user_id, product_id) WHERE user_id IS NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_compare_anon_product ON shop_compare_items (anonymous_token, product_id) WHERE anonymous_token IS NOT NULL;

      CREATE TABLE IF NOT EXISTS shop_orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_number TEXT NOT NULL UNIQUE,
        user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        cart_id INTEGER REFERENCES shop_carts(id) ON DELETE SET NULL,
        customer_email TEXT NOT NULL,
        customer_name TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','awaiting_payment','paid','confirmed','processing','purchased_from_supplier','shipped','delivered','cancelled','refunded')),
        payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid','pending','paid','failed','expired','refunded','partially_refunded','chargeback')),
        currency TEXT NOT NULL,
        subtotal_minor INTEGER NOT NULL CHECK (subtotal_minor >= 0),
        shipping_minor INTEGER NOT NULL CHECK (shipping_minor >= 0),
        tax_minor INTEGER NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
        total_minor INTEGER NOT NULL CHECK (total_minor >= 0),
        country_code TEXT NOT NULL,
        shipping_zone_id INTEGER REFERENCES shop_shipping_zones(id) ON DELETE SET NULL,
        shipping_rate_id INTEGER REFERENCES shop_shipping_rates(id) ON DELETE SET NULL,
        import_duty_notice TEXT NOT NULL DEFAULT '',
        idempotency_key TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        paid_at TEXT,
        cancelled_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_shop_orders_user ON shop_orders (user_id, id);
      CREATE INDEX IF NOT EXISTS idx_shop_orders_status ON shop_orders (status, payment_status, id);

      -- Immutable customer-visible product/price snapshots. These columns are public selling data only.
      CREATE TABLE IF NOT EXISTS shop_order_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id INTEGER NOT NULL REFERENCES shop_orders(id) ON DELETE CASCADE,
        product_id INTEGER REFERENCES shop_products(id) ON DELETE SET NULL,
        variant_id INTEGER REFERENCES shop_product_variants(id) ON DELETE SET NULL,
        product_slug TEXT NOT NULL,
        product_title TEXT NOT NULL,
        variant_name TEXT,
        sku TEXT,
        quantity INTEGER NOT NULL CHECK (quantity > 0),
        unit_price_minor INTEGER NOT NULL CHECK (unit_price_minor >= 0),
        line_total_minor INTEGER NOT NULL CHECK (line_total_minor >= 0),
        currency TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_shop_order_items ON shop_order_items (order_id);

      -- PII: server/admin access only. Never serialize these rows to public clients.
      CREATE TABLE IF NOT EXISTS shop_order_addresses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id INTEGER NOT NULL REFERENCES shop_orders(id) ON DELETE CASCADE,
        address_type TEXT NOT NULL CHECK (address_type IN ('shipping','billing')),
        full_name TEXT NOT NULL DEFAULT '',
        line1 TEXT NOT NULL DEFAULT '',
        line2 TEXT NOT NULL DEFAULT '',
        city TEXT NOT NULL DEFAULT '',
        region TEXT NOT NULL DEFAULT '',
        postal_code TEXT NOT NULL DEFAULT '',
        country_code TEXT NOT NULL,
        phone TEXT NOT NULL DEFAULT '',
        encryption_key_id TEXT,
        encrypted_payload TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_shop_order_addresses ON shop_order_addresses (order_id, address_type);

      CREATE TABLE IF NOT EXISTS shop_order_status_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id INTEGER NOT NULL REFERENCES shop_orders(id) ON DELETE CASCADE,
        status TEXT NOT NULL CHECK (status IN ('pending','awaiting_payment','paid','confirmed','processing','purchased_from_supplier','shipped','delivered','cancelled','refunded')),
        note TEXT NOT NULL DEFAULT '',
        actor_type TEXT NOT NULL DEFAULT 'system' CHECK (actor_type IN ('system','customer','admin','payment_provider')),
        actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_shop_order_status_events ON shop_order_status_events (order_id, id);

      -- PRIVATE payment/reconciliation data. Raw provider events never enter public DTOs.
      CREATE TABLE IF NOT EXISTS shop_payments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id INTEGER NOT NULL REFERENCES shop_orders(id) ON DELETE CASCADE,
        provider TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('disabled','created','pending','paid','failed','expired','cancelled','refunded','partially_refunded','chargeback')),
        amount_minor INTEGER NOT NULL CHECK (amount_minor >= 0),
        currency TEXT NOT NULL,
        provider_checkout_id TEXT,
        provider_payment_id TEXT,
        checkout_url TEXT,
        idempotency_key TEXT NOT NULL UNIQUE,
        live_mode INTEGER NOT NULL DEFAULT 0,
        expires_at TEXT,
        raw_payload_json TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_shop_payments_order ON shop_payments (order_id, id);

      CREATE TABLE IF NOT EXISTS shop_payment_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        payment_id INTEGER REFERENCES shop_payments(id) ON DELETE CASCADE,
        order_id INTEGER REFERENCES shop_orders(id) ON DELETE CASCADE,
        provider TEXT NOT NULL,
        provider_event_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        signature_valid INTEGER NOT NULL DEFAULT 0,
        processed INTEGER NOT NULL DEFAULT 0,
        raw_payload_json TEXT,
        error TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (provider, provider_event_id)
      );

      -- PRIVATE manual supplier purchase workflow.
      CREATE TABLE IF NOT EXISTS shop_supplier_orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id INTEGER NOT NULL REFERENCES shop_orders(id) ON DELETE CASCADE,
        order_item_id INTEGER REFERENCES shop_order_items(id) ON DELETE SET NULL,
        supplier_id INTEGER REFERENCES shop_suppliers(id) ON DELETE SET NULL,
        supplier_product_url TEXT NOT NULL,
        supplier_order_number TEXT,
        purchase_cost_minor INTEGER,
        shipping_cost_minor INTEGER,
        currency TEXT,
        status TEXT NOT NULL DEFAULT 'not_purchased' CHECK (status IN ('not_purchased','approved_for_purchase','purchased','shipped_by_supplier','delivered','cancelled','problem')),
        admin_approved INTEGER NOT NULL DEFAULT 0,
        purchased_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        purchased_at TEXT,
        tracking_number TEXT,
        carrier TEXT,
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_shop_supplier_orders ON shop_supplier_orders (order_id, status);

      CREATE TABLE IF NOT EXISTS shop_shipments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id INTEGER NOT NULL REFERENCES shop_orders(id) ON DELETE CASCADE,
        order_item_id INTEGER REFERENCES shop_order_items(id) ON DELETE SET NULL,
        supplier_order_id INTEGER REFERENCES shop_supplier_orders(id) ON DELETE SET NULL,
        carrier TEXT NOT NULL DEFAULT '',
        tracking_number TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','in_transit','out_for_delivery','delivered','exception','returned')),
        shipped_at TEXT,
        delivered_at TEXT,
        public_note TEXT NOT NULL DEFAULT '',
        private_note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS shop_email_outbox (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id INTEGER REFERENCES shop_orders(id) ON DELETE CASCADE,
        email_type TEXT NOT NULL,
        recipient TEXT NOT NULL,
        subject TEXT NOT NULL,
        body_text TEXT NOT NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sending','sent','failed','disabled','cancelled')),
        provider TEXT NOT NULL DEFAULT 'resend',
        provider_message_id TEXT,
        error TEXT,
        attempts INTEGER NOT NULL DEFAULT 0,
        next_retry_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        sent_at TEXT,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_email_outbox_due ON shop_email_outbox (status, next_retry_at, id);

      CREATE TABLE IF NOT EXISTS shop_import_jobs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        import_type TEXT NOT NULL CHECK (import_type IN ('manual','aliexpress_api')),
        status TEXT NOT NULL DEFAULT 'pending_verification' CHECK (status IN ('pending_verification','normalized','rejected','approved','failed')),
        supplier_url TEXT,
        input_json TEXT NOT NULL,
        normalized_json TEXT,
        error TEXT,
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        verified_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        verified_at TEXT,
        product_id INTEGER REFERENCES shop_products(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS shop_product_approval_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id INTEGER NOT NULL REFERENCES shop_products(id) ON DELETE CASCADE,
        action TEXT NOT NULL CHECK (action IN ('submitted','approved','rejected','published','unpublished','rights_verified','rights_rejected','authenticity_verified','authenticity_rejected')),
        from_status TEXT,
        to_status TEXT,
        actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_product_approval ON shop_product_approval_events (product_id, id);

      CREATE TABLE IF NOT EXISTS shop_admin_audit_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        action TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        details_json TEXT NOT NULL DEFAULT '{}',
        ip_hash TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_admin_audit ON shop_admin_audit_log (entity_type, entity_id, id);

      CREATE TABLE IF NOT EXISTS encyclopedia_articles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        slug TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        category TEXT NOT NULL CHECK (category IN ('automotive','anime','fictional_universe')),
        excerpt TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','archived')),
        author_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        published_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_encyclopedia ON encyclopedia_articles (category, status, published_at);

      CREATE TABLE IF NOT EXISTS community_posts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published','hidden','removed','locked')),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_community_posts ON community_posts (status, id);

      CREATE TABLE IF NOT EXISTS community_comments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        post_id INTEGER NOT NULL REFERENCES community_posts(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        body TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published','hidden','removed')),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_community_comments ON community_comments (post_id, status, id);

      CREATE TABLE IF NOT EXISTS community_reports (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        reporter_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        target_type TEXT NOT NULL CHECK (target_type IN ('post','comment','user')),
        target_id INTEGER NOT NULL,
        reason TEXT NOT NULL,
        details TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','under_review','resolved','dismissed')),
        assigned_to INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        resolved_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_community_reports ON community_reports (status, target_type, target_id);

      CREATE TABLE IF NOT EXISTS moderation_actions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        moderator_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        report_id INTEGER REFERENCES community_reports(id) ON DELETE SET NULL,
        target_type TEXT NOT NULL,
        target_id INTEGER NOT NULL,
        action TEXT NOT NULL,
        reason TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      INSERT OR IGNORE INTO shop_currencies (code, name, symbol, minor_units, is_active) VALUES
        ('LKR', 'Sri Lankan Rupee', 'Rs', 2, 1),
        ('USD', 'United States Dollar', '$', 2, 1);
    `,
  },
  {
    version: 2,
    name: "storefront-taxonomy-and-countries",
    sql: `
      -- Country directory only. Presence here is not a shipping guarantee;
      -- shop_shipping_zone_countries and per-product destination facts decide support.
      CREATE TABLE IF NOT EXISTS shop_countries (
        code TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        region TEXT NOT NULL DEFAULT '',
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      INSERT OR IGNORE INTO shop_countries (code, name, region) VALUES
        ('LK', 'Sri Lanka', 'South Asia'),
        ('US', 'United States', 'North America'),
        ('GB', 'United Kingdom', 'Europe'),
        ('IE', 'Ireland', 'Europe'),
        ('DE', 'Germany', 'Europe'),
        ('FR', 'France', 'Europe'),
        ('IT', 'Italy', 'Europe'),
        ('ES', 'Spain', 'Europe'),
        ('NL', 'Netherlands', 'Europe'),
        ('AU', 'Australia', 'Oceania'),
        ('CA', 'Canada', 'North America'),
        ('AE', 'United Arab Emirates', 'Middle East'),
        ('IN', 'India', 'South Asia'),
        ('SG', 'Singapore', 'Southeast Asia'),
        ('JP', 'Japan', 'East Asia');

      -- Realistic taxonomy requested by the business brief. These are empty
      -- navigation categories, not seeded inventory or proof of products.
      INSERT OR IGNORE INTO shop_categories (slug, name, description, sort_order, is_active) VALUES
        ('diecast-model-cars', 'Diecast Model Cars', 'Scale diecast road, race and collectible model cars.', 10, 1),
        ('hot-wheels', 'Hot Wheels', 'Hot Wheels cars, themed series, premium lines and track-compatible miniatures.', 20, 1),
        ('miniature-cars', 'Miniature Cars', 'Porsche, Lamborghini, Ferrari and other automotive miniatures.', 30, 1),
        ('anime-figures', 'Anime Figures', 'Anime statues, scale figures, prize figures and articulated character figures.', 40, 1),
        ('anime-merchandise', 'Anime Merchandise', 'Anime apparel, keychains, plush items, stationery and fan collectibles.', 50, 1),
        ('movie-collectibles', 'Movie Collectibles', 'Film replicas, figures, vehicles, props and display collectibles.', 60, 1),
        ('gaming-collectibles', 'Gaming Collectibles', 'Video-game figures, replicas, memorabilia and display pieces.', 70, 1),
        ('fictional-vehicles', 'Fictional Vehicles', 'Vehicles from films, anime, games and fictional universes.', 80, 1),
        ('collectors-accessories', 'Collectors'' Accessories', 'Display cases, stands, protectors, cleaning and collection-care accessories.', 90, 1);

      CREATE INDEX IF NOT EXISTS idx_shop_products_public_filters
        ON shop_products (status, scale, manufacturer, brand);
    `,
  },
  {
    version: 3,
    name: "collector-content-community",
    sql: `
      -- Collector-community restrictions are scoped to encyclopedia/community posts.
      -- They intentionally do not alter or disable the pre-existing squad, group
      -- or direct-message systems.
      CREATE TABLE IF NOT EXISTS community_user_restrictions (
        user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        status TEXT NOT NULL CHECK (status IN ('muted','banned')),
        reason TEXT NOT NULL DEFAULT '',
        moderator_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- Original editorial starter knowledge base. These entries are educational
      -- text written for FragForge, not copied supplier or publisher material.
      INSERT OR IGNORE INTO encyclopedia_articles
        (slug, title, category, excerpt, body, status, author_user_id, published_at)
      VALUES
        (
          'understanding-diecast-scales',
          'Understanding diecast model scales',
          'automotive',
          'A practical guide to 1:64, 1:43, 1:24 and other common diecast scales, with emphasis on display space and detail expectations.',
          '## What scale means
A diecast scale is a ratio comparing the model with the real vehicle. A 1:64 model is roughly one sixty-fourth the length, width and height of the original vehicle. Scale does not by itself prove accuracy, quality or licensing.

## Common collector scales
- 1:64: compact, widely collected and suitable for large themed displays.
- 1:43: larger cabinets or desk displays, often with more visible interior detail.
- 1:24 and 1:18: substantial display pieces that require much more shelf space.

## Choosing a scale
Measure the display area first, then compare verified product dimensions when they are available. Because manufacturers do not always use scale consistently, FragForge leaves scale blank unless the supplier information has been verified by an administrator.

Brand and model names remain the property of their respective owners. This article is independent educational content.',
          'published',
          NULL,
          datetime('now')
        ),
        (
          'reading-a-miniature-car-casting',
          'How to read a miniature car casting',
          'automotive',
          'Learn the difference between casting shape, paint, wheels, interior detail and licensing evidence before evaluating a miniature vehicle.',
          '## Start with the casting
The casting is the fundamental shape of the miniature. Look for believable panel gaps, window shapes, ride height and proportions. Product photographs can be misleading, so verified specifications and multiple angles matter.

## Details that change the collecting experience
- Paint finish and consistent panel coverage.
- Headlamp, grille and interior treatment.
- Wheel design, rolling behavior and axle visibility.
- Base material and assembly quality.

## Authenticity and rights
A famous vehicle name on a marketplace listing is not proof that the item is genuine or licensed. FragForge product approval requires administrator review of authenticity and intellectual-property risk before publication.

This guide is original editorial information and does not certify any individual product.',
          'published',
          NULL,
          datetime('now')
        ),
        (
          'anime-figure-types-and-grades',
          'Anime figure types and quality grades',
          'anime',
          'An original overview of scale figures, prize figures, articulated figures, statues and chibi-style collectibles.',
          '## Common figure types
- Scale figures: designed around a stated proportion such as 1/7 or 1/8.
- Prize figures: usually simpler and originally distributed through arcade or promotional systems.
- Articulated figures: poseable characters with interchangeable faces, hands or accessories.
- Statues and fixed-pose pieces: display-first objects, often with sculptural bases.
- Chibi figures: stylized small characters with exaggerated proportions.

## Quality is more than size
Sculpt sharpness, paint boundaries, face accuracy, stability, packaging and licensing evidence are all important. A larger item is not automatically better, and a low supplier price is not a customer-facing measure of value.

## Verification at FragForge
Character, series and manufacturer claims must be reviewed before publication. Missing or uncertain facts remain blank rather than being guessed.',
          'published',
          NULL,
          datetime('now')
        ),
        (
          'anime-figure-care-and-display',
          'Caring for and displaying anime figures',
          'anime',
          'Basic preservation practices for figure collectors: light, dust, humidity, assembly and safe handling.',
          '## Light and heat
Direct sunlight can fade paint and weaken some plastics over time. Keep figures away from windows, heaters and high-temperature display lighting.

## Dust and cleaning
Use soft brushes or air blown gently from a distance. Avoid household solvents and aggressive cloths. Test any cleaning method on an inconspicuous area first.

## Handling and assembly
Support large parts rather than thin hair, weapons or accessories. Keep small parts organized and retain original packaging when storage space permits.

## Display planning
Use stable shelving, measure depth before purchase and leave clearance around dynamic poses. Display cases and stands belong in the collectors-accessories category only after independent verification.',
          'published',
          NULL,
          datetime('now')
        ),
        (
          'collecting-fictional-vehicles',
          'Collecting vehicles from fictional universes',
          'fictional_universe',
          'A collector-oriented introduction to vehicles inspired by films, anime, games and imaginary worlds.',
          '## Why fictional vehicles are different
A fictional vehicle often carries story meaning beyond transportation. Design lineage, first appearance, pilot or driver, livery and on-screen variation can all matter to collectors.

## Questions to ask
- Which universe, series or game does the design come from?
- Is the object an exact miniature, a stylized interpretation or a generic lookalike?
- Are markings and color schemes consistent with the claimed source?
- Is there credible licensing or authenticity evidence?

## Rights matter
Presence in a marketplace does not prove permission to use a fictional brand or design. FragForge keeps authenticity and content-rights review separate from product visibility.',
          'published',
          NULL,
          datetime('now')
        ),
        (
          'evaluating-screen-inspired-replicas',
          'Evaluating screen-inspired replicas',
          'fictional_universe',
          'How collectors can compare proportions, markings, materials, packaging and licensing claims for replica collectibles.',
          '## Screen accuracy is a spectrum
Some replicas aim for exact proportions and markings. Others prioritize durability, price or play features. Neither approach is inherently wrong, but the product description should not blur the difference.

## Comparison checklist
- Overall silhouette and major dimensions.
- Color placement, decals and weathering.
- Moving parts, lights or sound features.
- Materials and assembly quality.
- Packaging, certificates and licensing statements.

## Evidence before publication
FragForge administrators must separate verified facts from seller claims. If scale, manufacturer or licensing status cannot be confirmed, the public catalogue should leave it blank or keep the product unpublished.

All fictional universes, characters and vehicle names remain the property of their respective owners.',
          'published',
          NULL,
          datetime('now')
        );
    `,
  },
  {
    version: 4,
    name: "security-pricing-concurrency-fixes",
    sql: `
      -- Canonical public catalogue prices must never be overwritten by a
      -- customer-controlled destination calculation. Existing rows predate the
      -- dimension and are treated as canonical audit rows; new checkout-only
      -- calculations are not persisted as catalogue prices at all.
      ALTER TABLE shop_price_calculation_snapshots ADD COLUMN snapshot_kind TEXT NOT NULL DEFAULT 'canonical';
      ALTER TABLE shop_price_calculation_snapshots ADD COLUMN destination_country_code TEXT;
      CREATE INDEX IF NOT EXISTS idx_shop_price_snapshots_canonical
        ON shop_price_calculation_snapshots (product_id, variant_id, snapshot_kind, destination_country_code, id);

      -- Environment-matched administrator rows were historically persistent
      -- even after the environment variable was revoked. Environment grants are
      -- now evaluated at request time only and legacy persisted rows are removed.
      DELETE FROM admin_users WHERE source = 'environment';

      -- Atomic leases prevent two workers/processes from transmitting the same
      -- outbox row concurrently. Lease expiry is numeric to avoid SQLite text
      -- datetime-format comparison mistakes.
      ALTER TABLE shop_email_outbox ADD COLUMN lease_token TEXT;
      ALTER TABLE shop_email_outbox ADD COLUMN lease_expires_at_epoch INTEGER;
      CREATE INDEX IF NOT EXISTS idx_email_outbox_lease ON shop_email_outbox (status, lease_expires_at_epoch);
    `,
  },
  {
    version: 5,
    name: "order-time-supplier-economics",
    sql: `
      -- Supplier purchase checklist rows are immutable order-time economic
      -- snapshots. Destination-specific supplier shipping and other costs must
      -- be preserved rather than recalculated from mutable current supply rows.
      ALTER TABLE shop_supplier_orders ADD COLUMN other_cost_minor INTEGER;
      ALTER TABLE shop_supplier_orders ADD COLUMN destination_country_code TEXT;
    `,
  },
  {
    version: 6,
    name: "cumulative-provider-refunds",
    sql: `
      -- Refund webhooks are distinct provider events. A single event amount is
      -- not enough to know whether cumulative partial refunds now equal the
      -- captured payment, so verified refund minor units are accumulated here
      -- transactionally as each unique provider event is applied.
      ALTER TABLE shop_payments ADD COLUMN refunded_minor INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {
    version: 7,
    name: "account-state-anonymous-token-isolation",
    sql: `
      -- Rows written while a browser was signed in must not remain readable
      -- through the earlier anonymous token after logout or cookie reuse. The
      -- authenticated user id is the sole identity for account-owned rows.
      UPDATE shop_wishlist_items SET anonymous_token = NULL WHERE user_id IS NOT NULL;
      UPDATE shop_compare_items SET anonymous_token = NULL WHERE user_id IS NOT NULL;
      UPDATE shop_recently_viewed SET anonymous_token = NULL WHERE user_id IS NOT NULL;
    `,
  },
  {
    version: 8,
    name: "partial-refund-fulfillment-resolutions",
    sql: `
      -- Partial refunds require an explicit administrative fulfillment decision.
      -- The resolution records which items (if any) are cancelled/resolved and
      -- the exact provider-refunded total it covers. A later additional refund
      -- invalidates the resolution automatically because the amount no longer
      -- matches, preventing silent fulfillment drift.
      CREATE TABLE IF NOT EXISTS shop_order_refund_resolutions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id INTEGER NOT NULL REFERENCES shop_orders(id) ON DELETE CASCADE,
        refunded_minor_covered INTEGER NOT NULL CHECK (refunded_minor_covered >= 0),
        resolution_type TEXT NOT NULL CHECK (resolution_type IN ('continue_fulfillment','cancel_items')),
        cancelled_item_ids_json TEXT NOT NULL DEFAULT '[]',
        reason TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        actor_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_refund_resolutions_order ON shop_order_refund_resolutions (order_id, id);
    `,
  },
  {
    version: 9,
    name: "expanded-original-encyclopedia-corpus",
    sql: `
      -- Additional original editorial material. This broadens the launch corpus
      -- without copying publisher, marketplace or supplier text; human editorial
      -- review remains part of content operations.
      INSERT OR IGNORE INTO encyclopedia_articles
        (slug, title, category, excerpt, body, status, author_user_id, published_at)
      VALUES
        (
          'hot-wheels-mainlines-premium-and-collector-lines',
          'Hot Wheels mainlines, premium series and collector lines',
          'automotive',
          'A neutral guide to common Hot Wheels product tiers, wheel types, packaging and realistic collector expectations.',
          '## Product tiers are not quality guarantees
Mainline cars are usually produced for broad distribution, while premium and collector-oriented series may use more detailed decoration, metal bodies or rubber-style tires. Exact construction varies by release and must be verified for each product.

## Evaluate the individual item
Compare paint coverage, tampos, wheel type, base material and packaging. A premium label does not automatically mean perfect assembly, and a mainline casting can still be highly desirable.

## Availability honesty
Small-scale vehicles can be regionally distributed or produced in waves. Marketplace availability claims should be checked before a store presents delivery or stock as verified. Hot Wheels and related names belong to their respective owners.',
          'published', NULL, datetime('now')
        ),
        (
          'diecast-storage-and-display-planning',
          'Planning storage and display for diecast collections',
          'automotive',
          'How to measure shelves, protect packaging, control sunlight and choose modular storage before a collection grows.',
          '## Measure before buying
Record shelf width, depth and vertical clearance. Carded vehicles, loose models, acrylic cases and larger scales consume very different space. Leave room for future acquisitions rather than filling every shelf immediately.

## Protect condition
Avoid direct sun, high heat, humidity and unstable stacking. Collectors who care about packaging should use appropriately sized protectors and avoid pressure on bubbles or corners.

## Organize for enjoyment
Themes by manufacturer, vehicle type, era or fictional universe are easier to maintain than constantly changing arrangements. Keep an inventory with purchase dates and condition notes, but do not expose private supplier economics in public collection posts.',
          'published', NULL, datetime('now')
        ),
        (
          'miniature-car-condition-grading-basics',
          'Miniature car condition grading basics',
          'automotive',
          'An introduction to consistent condition language for loose and packaged miniature vehicles.',
          '## Use observable facts
Condition descriptions should separate packaging, paint, wheels, axles, windows, interior and base. Words such as mint are weak unless the exact observed condition is explained.

## Photograph honestly
Use diffuse light and capture defects directly. Do not hide edge chips, bent axles, crushed bubbles or decal damage through extreme angles or heavy editing.

## Grading is contextual
Informal collector grading is not the same as professional authentication. FragForge product pages should rely on verified supplier and administrator evidence rather than exaggerated condition language.',
          'published', NULL, datetime('now')
        ),
        (
          'understanding-anime-figure-scales',
          'Understanding anime figure scales and dimensions',
          'anime',
          'Why stated scale, actual height, pose and base dimensions must all be checked before buying a display figure.',
          '## Scale is only a starting point
A 1/7 figure is not a universal height because characters have different canonical proportions and poses. Raised weapons, dynamic hair and large bases can change shelf requirements substantially.

## Check three measurements
Whenever possible verify height, width and depth. A figure may fit vertically while failing shelf depth because of a backward-leaning pose or scenic base.

## Do not infer missing facts
If a supplier page omits scale or dimensions, a responsible catalogue leaves those fields blank rather than copying guesses from unrelated listings. Verified measurements are especially important for international shipping and display planning.',
          'published', NULL, datetime('now')
        ),
        (
          'anime-figure-authenticity-warning-signs',
          'Anime figure authenticity warning signs',
          'anime',
          'Common warning signs in figure listings, including vague manufacturer claims, missing licensing evidence and inconsistent packaging photographs.',
          '## No single sign proves authenticity
Price, box printing or positive reviews alone do not prove that a figure is genuine. Evaluate manufacturer identity, distributor evidence, packaging consistency, sculpt quality and seller history together.

## Warning signs
- Character or series names used without a credible manufacturer claim.
- Stock photographs that do not match the item variation being sold.
- Missing or inconsistent copyright and licensing markings.
- Vague claims such as high quality version without traceable product identity.

## Risk-based review
FragForge requires administrator authenticity review before publication. Rejected or uncertain products must not be presented as verified collectibles.',
          'published', NULL, datetime('now')
        ),
        (
          'anime-merchandise-beyond-figures',
          'Anime merchandise beyond figures',
          'anime',
          'A practical overview of acrylic stands, keychains, plush items, apparel accessories and display goods for anime collectors.',
          '## Different objects need different verification
Acrylic stands, keychains, plush items, badges and small display goods often have different materials and licensing chains from scale figures. Size, printing method, fabric composition and official product identity should not be guessed.

## Practical collecting checks
Measure display space, inspect print alignment, consider sun exposure and keep small parts away from children or pets where appropriate. Plush and textile items need different cleaning care from PVC figures.

## Catalogue discipline
Character and series claims require evidence. Generic items inspired by an art style must not be described as official merchandise merely because they resemble a known design.',
          'published', NULL, datetime('now')
        ),
        (
          'fictional-universe-canonical-versions',
          'Understanding canonical versions in fictional universes',
          'fictional_universe',
          'Films, series, games and comics often contain multiple versions of the same vehicle or object; collectors should identify the exact source.',
          '## Names are not enough
A famous fictional vehicle may appear in several designs across films, series, games, comics or promotional art. The exact source version affects proportions, colors, markings and collector meaning.

## Record the evidence
A strong product description names the universe, version and relevant appearance when verified. If the item is a stylized interpretation rather than a direct replica, that distinction should be explicit.

## Avoid false precision
Do not invent scene accuracy or canonical scale when no authoritative reference exists. Careful uncertainty is more valuable than confident-sounding invented detail.',
          'published', NULL, datetime('now')
        ),
        (
          'displaying-fictional-vehicles-with-context',
          'Displaying fictional vehicles with context',
          'fictional_universe',
          'How collectors can use scale relationships, plaques, dioramas and lighting while preserving accuracy and safety.',
          '## Context improves a display
A small plaque can explain the universe, version or scene represented by a vehicle. Dioramas and backdrop prints can add atmosphere, but they should not conceal the condition or details of the collectible itself.

## Respect scale relationships
Mixing scales can be deliberate, yet viewers benefit when differences are clear. Measure bases and shelf depth before combining aircraft, cars, spacecraft or figures.

## Safety and preservation
Use stable shelves, low-heat lighting and secure supports. Fictional designs often have thin protruding parts, so leave handling clearance around wings, antennae, weapons and decorative stands.',
          'published', NULL, datetime('now')
        ),
        (
          'collector-accessories-that-actually-help',
          'Collector accessories that actually help',
          'fictional_universe',
          'How to evaluate cases, stands, protective sleeves, risers and lighting without assuming every accessory fits every collectible.',
          '## Fit comes first
Accessory usefulness depends on exact dimensions and weight. A display case or stand should be compared with measured object height, width, depth and center of gravity before purchase.

## Materials matter
Acrylic clarity, UV exposure, adhesive quality, padding and base stability all affect long-term display. Packaging photographs alone may not reveal whether parts yellow, scratch or loosen.

## Verified use cases
FragForge treats collectors accessories as a real catalogue category, not filler inventory. Products need verified dimensions, materials and compatibility notes before publication whenever those facts affect customer use.',
          'published', NULL, datetime('now')
        );
    `,
  },
  {
    version: 10,
    name: "stock-reservations-and-destination-provenance",
    sql: `
      -- Finite verified supplier stock is atomically reserved when an order is
      -- created. Reservations are released only for explicit order/item
      -- cancellation; fulfillment consumes them as sold stock.
      CREATE TABLE IF NOT EXISTS shop_stock_reservations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_item_id INTEGER NOT NULL UNIQUE REFERENCES shop_order_items(id) ON DELETE CASCADE,
        supply_id INTEGER NOT NULL REFERENCES shop_product_supply(id) ON DELETE CASCADE,
        quantity INTEGER NOT NULL CHECK (quantity > 0),
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_stock_reservations_supply ON shop_stock_reservations (supply_id);

      -- Destination rows copied from base supplier facts are inherited. Rows an
      -- administrator deliberately edits per country are custom. Base supply
      -- edits propagate to inherited rows (or invalidate them when unverified)
      -- while intentional custom overrides remain visible and intact.
      ALTER TABLE shop_product_supply_destinations ADD COLUMN fact_source TEXT NOT NULL DEFAULT 'custom'
        CHECK (fact_source IN ('inherited','custom'));
      -- Legacy rows have no explicit provenance. Rows whose effective facts
      -- still exactly match the current base supply facts are almost certainly
      -- the automatic copies created by the old synchronizer, so mark those as
      -- inherited and let future base edits propagate. Rows that differ remain
      -- custom rather than overwriting unknown administrator work.
      UPDATE shop_product_supply_destinations SET fact_source = 'inherited'
      WHERE EXISTS (
        SELECT 1 FROM shop_product_supply s
        WHERE s.id = shop_product_supply_destinations.supply_id
          AND (shop_product_supply_destinations.shipping_cost_minor IS NULL OR shop_product_supply_destinations.shipping_cost_minor = s.shipping_cost_minor)
          AND (shop_product_supply_destinations.currency IS NULL OR shop_product_supply_destinations.currency = s.cost_currency)
          AND ((shop_product_supply_destinations.delivery_min_days IS NULL AND s.delivery_min_days IS NULL) OR shop_product_supply_destinations.delivery_min_days = s.delivery_min_days)
          AND ((shop_product_supply_destinations.delivery_max_days IS NULL AND s.delivery_max_days IS NULL) OR shop_product_supply_destinations.delivery_max_days = s.delivery_max_days)
      );
      -- Bring legacy inherited copies into conformance immediately, including
      -- verification state that may already have diverged before provenance was
      -- introduced. Differing/custom rows are intentionally left untouched.
      UPDATE shop_product_supply_destinations
      SET shipping_cost_minor = (SELECT s.shipping_cost_minor FROM shop_product_supply s WHERE s.id = shop_product_supply_destinations.supply_id),
          currency = (SELECT s.cost_currency FROM shop_product_supply s WHERE s.id = shop_product_supply_destinations.supply_id),
          delivery_min_days = (SELECT s.delivery_min_days FROM shop_product_supply s WHERE s.id = shop_product_supply_destinations.supply_id),
          delivery_max_days = (SELECT s.delivery_max_days FROM shop_product_supply s WHERE s.id = shop_product_supply_destinations.supply_id),
          verified_at = (SELECT s.verified_at FROM shop_product_supply s WHERE s.id = shop_product_supply_destinations.supply_id),
          notes = (SELECT s.verification_notes FROM shop_product_supply s WHERE s.id = shop_product_supply_destinations.supply_id),
          updated_at = datetime('now')
      WHERE fact_source = 'inherited';
    `,
  },
  {
    version: 11,
    name: "bounded-payment-stock-holds-and-payment-review",
    sql: `
      -- Payment holds are bounded. Unpaid reservations stop consuming finite
      -- supplier availability after their expiry and can be safely re-acquired
      -- only inside the same serialized transaction that creates a replacement
      -- hosted checkout. Rows are retained as lifecycle/audit records rather
      -- than deleting the original supply linkage needed for safe re-reservation.
      ALTER TABLE shop_stock_reservations ADD COLUMN status TEXT NOT NULL DEFAULT 'active';
      ALTER TABLE shop_stock_reservations ADD COLUMN expires_at TEXT;
      ALTER TABLE shop_stock_reservations ADD COLUMN released_at TEXT;
      ALTER TABLE shop_stock_reservations ADD COLUMN consumed_at TEXT;
      UPDATE shop_stock_reservations
      SET expires_at = datetime(created_at, '+24 hours')
      WHERE expires_at IS NULL;
      CREATE INDEX IF NOT EXISTS idx_stock_reservations_expiry ON shop_stock_reservations (status, expires_at);

      -- A second verified capture for an order is real money movement but must
      -- never silently become normal fulfillment state. It is quarantined in a
      -- mandatory manual-review queue until an administrator reconciles refund/
      -- void/chargeback handling with the provider.
      ALTER TABLE shop_payments ADD COLUMN reconciliation_state TEXT;
      ALTER TABLE shop_payments ADD COLUMN provider_idempotency_key TEXT;
      CREATE TABLE IF NOT EXISTS shop_payment_manual_reviews (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id INTEGER NOT NULL REFERENCES shop_orders(id) ON DELETE CASCADE,
        payment_id INTEGER REFERENCES shop_payments(id) ON DELETE SET NULL,
        review_type TEXT NOT NULL CHECK (review_type IN ('duplicate_capture','amount_mismatch','orphaned_capture','late_capture')),
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','in_review','resolved')),
        reason TEXT NOT NULL,
        resolution_notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        resolved_at TEXT,
        resolved_by INTEGER REFERENCES users(id) ON DELETE SET NULL
      );
      CREATE INDEX IF NOT EXISTS idx_payment_manual_reviews_status ON shop_payment_manual_reviews (status, id);
    `,
  },
  {
    version: 12,
    name: "exact-verified-destination-shipping-and-payment-mode-safety",
    sql: `
      -- Legacy destination rows could be marked verified while their shipping
      -- cost/currency was blank, causing checkout silently to inherit the base
      -- supplier delivery price. Blank facts are not verified facts: invalidate
      -- those rows and remove them from the verified ships-to projection until
      -- an administrator enters exact evidence.
      UPDATE shop_product_supply_destinations
      SET verified_at = NULL,
          notes = trim(COALESCE(notes, '') || ' Invalidated: exact destination shipping cost/currency is required for verification.'),
          updated_at = datetime('now')
      WHERE verified_at IS NOT NULL
        AND (shipping_cost_minor IS NULL OR currency IS NULL OR trim(currency) = '');

      UPDATE shop_product_supply
      SET ships_to_json = (
        SELECT json_group_array(country_code) FROM (
          SELECT DISTINCT country_code
          FROM shop_product_supply_destinations
          WHERE supply_id = shop_product_supply.id AND verified_at IS NOT NULL
          ORDER BY country_code
        )
      ),
      updated_at = datetime('now');
    `,
  },
];

export function ensureShopSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const rows = db
    .prepare("SELECT version FROM schema_migrations")
    .all() as Array<{ version: number }>;
  const applied = new Set(rows.map((row) => row.version));

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(migration.sql);
      db.prepare("INSERT INTO schema_migrations (version, name) VALUES (?, ?)").run(
        migration.version,
        migration.name,
      );
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  bootstrapEnvironmentAdmins(db);
}

function bootstrapEnvironmentAdmins(db: DatabaseSync): void {
  // Environment authorization is intentionally evaluated at request time from
  // exact numeric ADMIN_USER_IDS and is not copied into persistent storage.
  // Persisted environment rows would otherwise survive revocation. Email-based
  // bootstrap is unsafe because account registration does not prove mailbox
  // ownership; remove any rows created by earlier insecure versions.
  db.prepare("DELETE FROM admin_users WHERE source = 'environment'").run();
}
