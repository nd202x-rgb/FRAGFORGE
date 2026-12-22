export type ProductStatus =
  | "draft"
  | "pending_approval"
  | "approved"
  | "published"
  | "unpublished"
  | "rejected";

export type OrderStatus =
  | "pending"
  | "awaiting_payment"
  | "paid"
  | "confirmed"
  | "processing"
  | "purchased_from_supplier"
  | "shipped"
  | "delivered"
  | "cancelled"
  | "refunded";

export type PaymentStatus =
  | "unpaid"
  | "pending"
  | "paid"
  | "failed"
  | "expired"
  | "refunded"
  | "partially_refunded"
  | "chargeback";

export interface PublicMoneyDTO {
  amountMinor: number;
  currency: string;
}

export interface PublicProductImageDTO {
  id: number;
  url: string;
  alt: string;
  sortOrder: number;
  isPrimary: boolean;
}

export interface PublicProductVariantDTO {
  id: number;
  sku: string;
  name: string;
  attributes: Record<string, string>;
  stockStatus: "unknown" | "in_stock" | "out_of_stock" | "limited" | "preorder";
  /** Exact checkout-rule supply availability for this variant; never inferred from another variant. */
  availability: "available" | "unavailable" | "unknown";
  price: PublicMoneyDTO | null;
}

export interface PublicProductSpecificationDTO {
  name: string;
  value: string;
  sortOrder: number;
}

export interface PublicProductDTO {
  id: number;
  slug: string;
  title: string;
  description: string;
  category: { id: number; slug: string; name: string } | null;
  scale: string | null;
  manufacturer: string | null;
  brand: string | null;
  price: PublicMoneyDTO | null;
  availability: "available" | "unavailable" | "unknown";
  deliveryEstimate: { minDays: number | null; maxDays: number | null } | null;
  images: PublicProductImageDTO[];
  variants: PublicProductVariantDTO[];
  specifications: PublicProductSpecificationDTO[];
  publishedAt: string | null;
}

/** PRIVATE: admin-only fields. Never pass this object to public pages/APIs. */
export interface AdminSupplyDTO {
  id: number;
  supplierId: number;
  supplierName: string;
  supplierProductUrl: string;
  supplierItemId: string | null;
  cost: PublicMoneyDTO;
  supplierShipping: PublicMoneyDTO;
  otherCost: PublicMoneyDTO;
  availabilityState: string;
  stockQuantity: number | null;
  shipsTo: string[];
  deliveryMinDays: number | null;
  deliveryMaxDays: number | null;
  verifiedAt: string | null;
  verificationNotes: string;
  lastCheckedAt: string | null;
}

/** PRIVATE: admin-only economics. Never pass this object to public pages/APIs. */
export interface AdminPricingDTO {
  totalCost: PublicMoneyDTO;
  sellingPrice: PublicMoneyDTO;
  estimatedProfit: PublicMoneyDTO;
  estimatedMarginBp: number;
  ruleId: number | null;
  calculatedAt: string | null;
}

/** PRIVATE: full administrative product representation. */
export interface AdminProductDTO extends PublicProductDTO {
  status: ProductStatus;
  contentRightsStatus: string;
  authenticityStatus: string;
  authenticityNotes: string;
  verificationNotes: string;
  verifiedAt: string | null;
  supply: AdminSupplyDTO[];
  pricing: AdminPricingDTO | null;
  createdAt: string;
  updatedAt: string;
}

export interface PublicCartLineDTO {
  id: number;
  productId: number;
  productSlug: string;
  productTitle: string;
  variantId: number | null;
  variantName: string | null;
  imageUrl: string | null;
  quantity: number;
  unitPrice: PublicMoneyDTO;
  lineTotal: PublicMoneyDTO;
}

export interface PublicCartUnavailableItemDTO {
  cartItemId: number;
  productId: number;
  productTitle: string;
  variantId: number | null;
  quantity: number;
  reason: string;
}

export interface PublicCartDTO {
  id: number;
  currency: string;
  items: PublicCartLineDTO[];
  unavailableItems: PublicCartUnavailableItemDTO[];
  subtotal: PublicMoneyDTO;
}

export interface StorefrontCartLineDTO extends PublicCartLineDTO {
  displayUnitPrice: PublicDisplayMoneyDTO;
  displayLineTotal: PublicDisplayMoneyDTO;
}

export interface StorefrontCartDTO extends Omit<PublicCartDTO, "items"> {
  items: StorefrontCartLineDTO[];
  displaySubtotal: PublicDisplayMoneyDTO;
  displayCurrency: string;
  conversionNotice: string | null;
  /** When set, displayed line prices are localized using verified destination facts for this country. */
  priceDestinationCountryCode: string | null;
}


export interface PublicCheckoutQuoteItemDTO {
  productId: number;
  variantId: number | null;
  productTitle: string;
  variantName: string | null;
  quantity: number;
  unitPrice: PublicMoneyDTO;
  lineTotal: PublicMoneyDTO;
}

export interface PublicCheckoutQuoteDTO {
  cartId: number;
  countryCode: string;
  shippingRateId: number;
  currency: string;
  items: PublicCheckoutQuoteItemDTO[];
  subtotal: PublicMoneyDTO;
  shipping: PublicMoneyDTO;
  tax: PublicMoneyDTO;
  total: PublicMoneyDTO;
  quoteHash: string;
}

export interface OrderAddressInput {
  fullName: string;
  line1: string;
  line2?: string;
  city: string;
  region?: string;
  postalCode?: string;
  countryCode: string;
  phone?: string;
}

export interface PublicOrderLineDTO {
  /** True only when an exact partial-refund administrative resolution cancelled this item. */
  cancelledAfterRefund: boolean;
  productSlug: string;
  productTitle: string;
  variantName: string | null;
  sku: string | null;
  quantity: number;
  unitPrice: PublicMoneyDTO;
  lineTotal: PublicMoneyDTO;
}

export interface PublicOrderStatusEventDTO {
  status: OrderStatus;
  note: string;
  actorType: "system" | "customer" | "admin" | "payment_provider";
  createdAt: string;
}

export interface PublicShipmentDTO {
  carrier: string;
  trackingNumber: string;
  status: "pending" | "in_transit" | "out_for_delivery" | "delivered" | "exception" | "returned";
  shippedAt: string | null;
  deliveredAt: string | null;
  publicNote: string;
}

export interface PublicOrderDTO {
  orderNumber: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  currency: string;
  subtotal: PublicMoneyDTO;
  shipping: PublicMoneyDTO;
  tax: PublicMoneyDTO;
  total: PublicMoneyDTO;
  countryCode: string;
  importDutyNotice: string;
  items: PublicOrderLineDTO[];
  statusEvents: PublicOrderStatusEventDTO[];
  shipments: PublicShipmentDTO[];
  createdAt: string;
}

export interface PublicOrderSummaryDTO {
  orderNumber: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  total: PublicMoneyDTO;
  itemCount: number;
  createdAt: string;
}

export interface PublicDisplayMoneyDTO extends PublicMoneyDTO {
  formatted: string;
  sourceAmountMinor: number;
  sourceCurrency: string;
  conversionApplied: boolean;
  conversionAvailable: boolean;
}

export interface PublicCountryDTO {
  code: string;
  name: string;
  region: string;
  supported: boolean;
  zoneName: string | null;
  importDutyNotice: string | null;
  shippingRates: Array<{
    id: number;
    name: string;
    price: PublicMoneyDTO;
    minDeliveryDays: number | null;
    maxDeliveryDays: number | null;
  }>;
}

export interface PublicDestinationDTO {
  countryCode: string | null;
  zoneStatus: "not_selected" | "supported" | "unsupported";
  productDeliveryStatus: "not_selected" | "verified" | "partially_verified" | "unverified" | "unsupported";
  deliveryEstimate: { minDays: number | null; maxDays: number | null } | null;
  /** Per-active-variant truth using the same exact/fallback supply selection as checkout. */
  variantDelivery: Record<string, {
    status: "verified" | "unverified";
    deliveryEstimate: { minDays: number | null; maxDays: number | null } | null;
  }>;
  customerShippingRate: {
    name: string;
    price: PublicDisplayMoneyDTO;
    minDeliveryDays: number | null;
    maxDeliveryDays: number | null;
  } | null;
  importDutyNotice: string | null;
  message: string;
}

export interface StorefrontProductDTO extends PublicProductDTO {
  displayPrice: PublicDisplayMoneyDTO | null;
  displayVariantPrices: Record<string, PublicDisplayMoneyDTO | null>;
  destination: PublicDestinationDTO;
  /** Selected destination used for destination-aware pricing attempts, when any. */
  priceDestinationCountryCode: string | null;
  /** Exactly which price rows were recalculated from verified destination facts; fallback rows remain destination-neutral. */
  localizedBasePrice: boolean;
  localizedVariantPrices: Record<string, boolean>;
}

export interface PublicCategoryDTO {
  id: number;
  slug: string;
  name: string;
  description: string;
  productCount: number;
}

export interface PublicCatalogFacetsDTO {
  scales: string[];
  manufacturers: string[];
  brands: string[];
}

export interface PublicLocalizationDTO {
  countries: PublicCountryDTO[];
  currencies: Array<{ code: string; name: string; symbol: string; minorUnits: number }>;
  fxRates: Array<{
    baseCurrency: string;
    targetCurrency: string;
    rate: string;
  }>;
  preference: { countryCode: string | null; currency: string };
}
