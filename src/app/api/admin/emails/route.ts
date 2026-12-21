import { NextResponse } from "next/server";
import { z } from "zod";
import { apiErrorResponse, requireAdminApi } from "@/lib/shop/api";
import { listEmailOutbox } from "@/lib/shop/email";

export const dynamic = "force-dynamic";

const querySchema = z.object({ limit: z.coerce.number().int().min(1).max(250).default(100) });

export async function GET(request: Request) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const query = querySchema.parse({ limit: new URL(request.url).searchParams.get("limit") ?? undefined });
    return NextResponse.json({
      data: {
        emails: listEmailOutbox(auth.actor, query.limit),
        configuration: {
          resendConfigured: Boolean(process.env.RESEND_API_KEY),
          senderConfigured: Boolean(process.env.ORDERS_FROM_EMAIL),
          adminRecipientConfigured: Boolean(process.env.ADMIN_ORDER_EMAIL),
          required: ["RESEND_API_KEY", "ORDERS_FROM_EMAIL", "ADMIN_ORDER_EMAIL", "verified Resend sender/domain", "APP_BASE_URL"],
        },
      },
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
