import { NextResponse } from "next/server";
import { createSupplyRecord, listSupplyRecords } from "@/lib/shop/suppliers";
import { apiErrorResponse, requireAdminApi } from "@/lib/shop/api";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

/** PRIVATE admin-only supplier economics/availability feed for dashboard screens. */
export async function GET() {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    return NextResponse.json({ data: listSupplyRecords(auth.actor) });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

/** Creates an exact generic or variant-specific supply record after admin verification input. */
export async function POST(req: Request) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const record = createSupplyRecord(await readBoundedJson(req).catch(() => null), auth.actor);
    return NextResponse.json({ data: record }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
