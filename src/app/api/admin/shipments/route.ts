import { NextResponse } from "next/server";
import { z } from "zod";
import { apiErrorResponse, requireAdminApi } from "@/lib/shop/api";
import { sendDueEmails } from "@/lib/shop/email";
import { upsertOrderShipment } from "@/lib/shop/order-admin";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

const shipmentSchema = z.object({
  shipmentId: z.number().int().positive().optional(),
  orderId: z.number().int().positive(),
  orderItemId: z.number().int().positive().nullable().optional(),
  supplierOrderId: z.number().int().positive().nullable().optional(),
  carrier: z.string().min(1).max(120),
  trackingNumber: z.string().min(3).max(160),
  status: z.enum(["pending", "in_transit", "out_for_delivery", "delivered", "exception", "returned"]).default("in_transit"),
  publicNote: z.string().max(1000).default(""),
  privateNote: z.string().max(2000).default(""),
});

async function saveShipment(request: Request, actor: Parameters<typeof upsertOrderShipment>[1]) {
  const body = shipmentSchema.parse(await readBoundedJson(request).catch(() => null));
  const result = upsertOrderShipment(body, actor);
  const emailDelivery = await sendDueEmails(4);
  return NextResponse.json({ data: { ...result, emailDelivery } }, { status: body.shipmentId ? 200 : 201 });
}

export async function POST(request: Request) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    return await saveShipment(request, auth.actor);
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function PATCH(request: Request) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    return await saveShipment(request, auth.actor);
  } catch (error) {
    return apiErrorResponse(error);
  }
}
