import { NextResponse } from "next/server";
import { z } from "zod";
import { apiErrorResponse, requireAdminApi } from "@/lib/shop/api";
import { listAdminOrders } from "@/lib/shop/order-admin";

export const dynamic = "force-dynamic";

const querySchema = z.object({
  status: z
    .enum([
      "pending",
      "awaiting_payment",
      "paid",
      "confirmed",
      "processing",
      "purchased_from_supplier",
      "shipped",
      "delivered",
      "cancelled",
      "refunded",
    ])
    .optional(),
  query: z.string().max(160).optional(),
  limit: z.coerce.number().int().min(1).max(250).default(100),
});

export async function GET(request: Request) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const url = new URL(request.url);
    const query = querySchema.parse({
      status: url.searchParams.get("status") ?? undefined,
      query: url.searchParams.get("query") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
    });
    return NextResponse.json({ data: { orders: listAdminOrders(auth.actor, query) } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
