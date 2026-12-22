import { NextResponse } from "next/server";
import { createManualProductDraft } from "@/lib/shop/catalog";
import { apiErrorResponse, requireAdminApi } from "@/lib/shop/api";
import { listImportJobs } from "@/lib/shop/suppliers";
import { auditAdminAction } from "@/lib/shop/admin";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    return NextResponse.json({ data: listImportJobs(auth.actor) });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

/**
 * Compliant manual supplier import: validates a pasted product URL locally,
 * accepts administrator-entered verified facts, and creates a pending draft.
 * It never fetches, crawls or scrapes AliExpress or any other supplier.
 */
export async function POST(req: Request) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const body = await readBoundedJson(req).catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "JSON object body required" }, { status: 400 });
    }
    const result = createManualProductDraft(body, auth.actor);
    auditAdminAction({
      actor: auth.actor,
      action: "manual_product_imported",
      entityType: "shop_product",
      entityId: result.productId,
      details: { importJobId: result.importJobId, method: "manual_paste_and_verify" },
    });
    return NextResponse.json(
      {
        data: {
          ...result,
          status: "pending_approval",
          publicVisibility: "hidden_until_rights_authenticity_approval_and_publication",
        },
      },
      { status: 201 },
    );
  } catch (error) {
    return apiErrorResponse(error);
  }
}
