import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { persistentUploadsDirectory } from "@/lib/data-paths";
import { getDb } from "@/lib/db";
import { getCurrentUser, isAdminUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

const TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

/** Filename-only product media route; path traversal is structurally impossible. */
export async function GET(_req: Request, ctx: RouteContext<"/uploads/products/[filename]">) {
  const { filename } = await ctx.params;
  if (!/^[a-z0-9-]+\.(jpg|png|webp)$/i.test(filename)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const extension = path.extname(filename).toLowerCase();
  // Product media is revocable rights-controlled commerce data. Never serve it
  // merely because a correctly named file exists: the current database row must
  // still exist, have approved/owned/licensed/supplier-provided rights, and
  // belong to a currently published product. Deleted/rejected/unpublished rows
  // therefore disappear immediately instead of surviving in a year-long cache.
  const image = getDb()
    .prepare(
      `SELECT i.id FROM shop_product_images i
       JOIN shop_products p ON p.id = i.product_id
       WHERE i.url = ?
         AND p.status = 'published'
         AND i.rights_status IN ('approved','licensed','supplier_provided','owned')
       LIMIT 1`,
    )
    .get(`/uploads/products/${filename}`) as { id: number } | undefined;
  let administratorReview = false;
  if (!image) {
    // Administrators must still inspect pending/unpublished media while making
    // rights decisions. This is cookie-authenticated private access, never a
    // public cacheable distribution path.
    const user = await getCurrentUser();
    if (!user || !isAdminUser(user)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const adminImage = getDb()
      .prepare("SELECT id FROM shop_product_images WHERE url = ? LIMIT 1")
      .get(`/uploads/products/${filename}`) as { id: number } | undefined;
    if (!adminImage) return NextResponse.json({ error: "Not found" }, { status: 404 });
    administratorReview = true;
  }
  try {
    const bytes = await readFile(path.join(persistentUploadsDirectory("products"), filename));
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "content-type": TYPES[extension],
        "cache-control": administratorReview ? "private, no-store" : "public, max-age=30, must-revalidate",
        "x-content-type-options": "nosniff",
      },
    });
  } catch {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
}
