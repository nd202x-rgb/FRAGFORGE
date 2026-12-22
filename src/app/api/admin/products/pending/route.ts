import { NextResponse } from "next/server";
import { listProductApprovalQueue } from "@/lib/shop/admin";
import { apiErrorResponse, requireAdminApi } from "@/lib/shop/api";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    return NextResponse.json({ data: listProductApprovalQueue(auth.actor) });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
