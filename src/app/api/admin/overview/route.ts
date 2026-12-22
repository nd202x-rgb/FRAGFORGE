import { NextResponse } from "next/server";
import { apiErrorResponse, requireAdminApi } from "@/lib/shop/api";
import { getAdminOverviewMetrics } from "@/lib/shop/dashboard";

export const dynamic = "force-dynamic";

/** PRIVATE admin overview metrics, including private product-line contribution. Admin-only. */
export async function GET() {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    return NextResponse.json({ data: getAdminOverviewMetrics(auth.actor) });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
