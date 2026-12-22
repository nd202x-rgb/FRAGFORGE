import { z } from "zod";
import { getDb } from "@/lib/db";
import { readShopPreferences, writeShopPreferences } from "@/lib/shop/identity";
import { publicApiError, publicJson } from "@/lib/shop/public-api";
import { publicLocalization } from "@/lib/shop/storefront";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

const preferenceSchema = z.object({
  countryCode: z.string().regex(/^[A-Z]{2}$/).nullable().optional(),
  currency: z.string().regex(/^[A-Z]{3}$/).optional(),
});

export async function GET() {
  try {
    return publicJson(publicLocalization(await readShopPreferences()));
  } catch (error) {
    return publicApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const input = preferenceSchema.parse(await readBoundedJson(request).catch(() => null));
    const current = await readShopPreferences();
    const next = {
      countryCode: input.countryCode === undefined ? current.countryCode : input.countryCode,
      currency: input.currency ?? current.currency,
    };
    const db = getDb();
    if (next.countryCode) {
      const country = db
        .prepare("SELECT code FROM shop_countries WHERE code = ? AND is_active = 1")
        .get(next.countryCode);
      if (!country) throw new Error("Unsupported country selection");
    }
    const currency = db
      .prepare("SELECT code FROM shop_currencies WHERE code = ? AND is_active = 1")
      .get(next.currency);
    if (!currency) throw new Error("Unsupported currency selection");
    await writeShopPreferences(request, next);
    return publicJson(publicLocalization(next));
  } catch (error) {
    return publicApiError(error);
  }
}
