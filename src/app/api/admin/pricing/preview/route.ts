import { NextResponse } from "next/server";
import { z } from "zod";
import { apiErrorResponse, requireAdminApi } from "@/lib/shop/api";
import { calculateProductPrice } from "@/lib/shop/pricing";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

const previewSchema = z.object({
  productId: z.number().int().positive(),
  variantId: z.number().int().positive().nullable().optional(),
  destinationCountryCode: z.string().regex(/^[A-Z]{2}$/).optional(),
  persistSnapshot: z.boolean().default(false),
});

/** PRIVATE pricing preview: response contains supplier cost/profit/margin. Admin-only. */
export async function POST(req: Request) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const body = previewSchema.parse(await readBoundedJson(req).catch(() => null));
    const result = calculateProductPrice({
      productId: body.productId,
      variantId: body.variantId ?? null,
      destinationCountryCode: body.destinationCountryCode,
      actorUserId: auth.actor.id,
      persistSnapshot: body.persistSnapshot,
    });
    return NextResponse.json({ data: result });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
