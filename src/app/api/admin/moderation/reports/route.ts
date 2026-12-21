import { NextResponse } from "next/server";
import { z } from "zod";
import { apiErrorResponse, requireAdminApi } from "@/lib/shop/api";
import { listCommunityReportsAdmin, setReportStatus } from "@/lib/shop/dashboard";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    return NextResponse.json({ data: listCommunityReportsAdmin(auth.actor) });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function PATCH(req: Request) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const body = z
      .object({
        reportId: z.number().int().positive(),
        status: z.enum(["open", "under_review", "resolved", "dismissed"]),
      })
      .parse(await readBoundedJson(req).catch(() => null));
    setReportStatus(auth.actor, body.reportId, body.status);
    return NextResponse.json({ data: { completed: true } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
