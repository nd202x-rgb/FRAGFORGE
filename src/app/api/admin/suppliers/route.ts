import { NextResponse } from "next/server";
import { createSupplier, listSuppliers } from "@/lib/shop/suppliers";
import { apiErrorResponse, requireAdminApi } from "@/lib/shop/api";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    return NextResponse.json({ data: listSuppliers(auth.actor) });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function POST(req: Request) {
  const auth = await requireAdminApi();
  if (auth.response) return auth.response;
  try {
    const body = await readBoundedJson(req).catch(() => null);
    const supplier = createSupplier(body, auth.actor);
    return NextResponse.json({ data: supplier }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
