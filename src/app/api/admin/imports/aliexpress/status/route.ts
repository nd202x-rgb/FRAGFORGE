import { NextResponse } from "next/server";
import { apiErrorResponse, requireAdminApi } from "@/lib/shop/api";
import { getAliExpressAdapterState } from "@/lib/suppliers/aliexpress";

export const dynamic = "force-dynamic";

/** Admin-only readiness report; intentionally contains no credential values. */
export async function GET() {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    return NextResponse.json({ data: getAliExpressAdapterState() });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
