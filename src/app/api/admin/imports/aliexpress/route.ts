import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminApi, apiErrorResponse } from "@/lib/shop/api";
import {
  AliExpressOfficialClient,
  getAliExpressAdapterState,
  normalizeAliExpressOfficialImport,
  parseAliExpressProductUrl,
} from "@/lib/suppliers/aliexpress";
import { copyAuthorizedAliExpressApiImages, discardCopiedAliExpressApiImages } from "@/lib/suppliers/aliexpress-media";
import { createManualProductDraft } from "@/lib/shop/catalog";
import { auditAdminAction } from "@/lib/shop/admin";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

const importSchema = z.object({
  productUrl: z.string().url().max(2048),
  countryCode: z.string().regex(/^[A-Z]{2}$/).default("LK"),
  currency: z.string().regex(/^[A-Z]{3}$/).default("USD"),
  categorySlug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(120).default("diecast-model-cars"),
});

/**
 * Official AliExpress API pending-draft import. This endpoint performs no
 * scraping and is unreachable until approved credentials, exact gateway and
 * post-test-console validation are explicitly configured. Raw provider payloads
 * are never returned to the browser.
 */
export async function POST(req: Request) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const state = getAliExpressAdapterState();
    if (!state.enabled) {
      return NextResponse.json(
        {
          error: state.reason,
          missingConfiguration: state.missingConfiguration,
          requiredApprovalSteps: state.requiredApprovalSteps,
        },
        { status: 503 },
      );
    }
    const parsed = importSchema.parse(await readBoundedJson(req).catch(() => null));
    const product = parseAliExpressProductUrl(parsed.productUrl);
    if (!product.isAliExpressHost || !product.productId) {
      return NextResponse.json({ error: "A valid individual HTTPS AliExpress product URL is required" }, { status: 400 });
    }

    const client = new AliExpressOfficialClient();
    const detailPayload = await client.getProduct(product.productId, {
      country: parsed.countryCode,
      currency: parsed.currency,
    });
    const freightPayload = await client.queryFreight({
      productId: product.productId,
      quantity: 1,
      countryCode: parsed.countryCode,
      currency: parsed.currency,
    });
    const normalized = normalizeAliExpressOfficialImport({
      detailPayload,
      freightPayload,
      productUrl: product.normalizedUrl,
      productId: product.productId,
      countryCode: parsed.countryCode,
      currency: parsed.currency,
      categorySlug: parsed.categorySlug,
    });
    // Official API image URLs normally point at the supplier marketplace CDN.
    // They are deliberately not accepted as public image URLs. Copy the exact
    // API-returned assets into validated FragForge-owned local storage instead;
    // this operation itself remains impossible until written media reuse
    // authorization is explicitly configured along with the approved API state.
    const copiedImages = await copyAuthorizedAliExpressApiImages(normalized.sourceImages);
    const draftInput = { ...normalized, images: copiedImages };
    let result: { productId: number; importJobId: number };
    try {
      result = createManualProductDraft(draftInput, auth.actor);
    } catch (error) {
      // The media bytes were fetched before the database transaction because
      // network I/O must not be performed inside BEGIN IMMEDIATE. If the draft
      // transaction rolls back, remove the now-unreferenced controlled copies.
      await discardCopiedAliExpressApiImages(copiedImages);
      throw error;
    }
    auditAdminAction({
      actor: auth.actor,
      action: "official_aliexpress_product_imported",
      entityType: "shop_product",
      entityId: result.productId,
      details: { importJobId: result.importJobId, productId: product.productId, countryCode: parsed.countryCode },
    });
    return NextResponse.json({
      data: {
        ...result,
        status: "pending_approval",
        warning: "Official API data is still unapproved. Images were controlled-copied to local storage only because explicit media authorization is configured; verify exact variants, SKU-level pricing, stock, delivery, authenticity/IP and image/content rights before publication.",
      },
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
