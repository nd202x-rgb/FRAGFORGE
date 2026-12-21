import { NextResponse } from "next/server";
import { z } from "zod";
import { apiErrorResponse, requireAdminApi } from "@/lib/shop/api";
import { sendDueEmails } from "@/lib/shop/email";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ limit: z.number().int().min(1).max(50).default(10) }).default({ limit: 10 });

export async function POST(request: Request) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const body = bodySchema.parse(await readBoundedJson(request).catch(() => ({})));
    const result = await sendDueEmails(body.limit);
    return NextResponse.json({ data: result });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
