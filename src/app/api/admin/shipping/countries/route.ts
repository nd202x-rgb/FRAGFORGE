import { NextResponse } from "next/server";
import { apiErrorResponse, requireAdminApi } from "@/lib/shop/api";
import { upsertShippingCountry } from "@/lib/shop/shipping";
import { auditAdminAction } from "@/lib/shop/admin";
import { getDb } from "@/lib/db";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

/** Admin country-directory read used before configuring honest destination support. */
export async function GET() {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const rows = getDb()
      .prepare("SELECT code, name, region, is_active AS isActive FROM shop_countries ORDER BY name")
      .all()
      .map((row) => ({ ...(row as Record<string, unknown>), isActive: Number((row as { isActive: number }).isActive) === 1 }));
    return NextResponse.json({ data: rows });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

/** Creates or corrects a country directory entry; shipping still requires zones/rates. */
export async function POST(req: Request) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const body = await readBoundedJson(req).catch(() => null);
    upsertShippingCountry(body, auth.actor);
    const code = typeof body === "object" && body && "code" in body ? String(body.code) : "unknown";
    auditAdminAction({ actor: auth.actor, action: "shipping_country_upsert", entityType: "shop_country", entityId: code });
    return NextResponse.json({ data: { completed: true } }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
