import { NextResponse } from "next/server";
import { apiErrorResponse, integerPathId, requireAdminApi } from "@/lib/shop/api";
import { auditAdminAction } from "@/lib/shop/admin";
import { retryEmailOutboxRow } from "@/lib/shop/email";

export const dynamic = "force-dynamic";

export async function POST(_request: Request, ctx: RouteContext<"/api/admin/emails/[id]/retry">) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const { id } = await ctx.params;
    const outboxId = integerPathId(id, "email outbox id");
    retryEmailOutboxRow(outboxId, auth.actor);
    auditAdminAction({
      actor: auth.actor,
      action: "email_outbox_retry",
      entityType: "shop_email_outbox",
      entityId: outboxId,
    });
    return NextResponse.json({ data: { outboxId, queued: true } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
