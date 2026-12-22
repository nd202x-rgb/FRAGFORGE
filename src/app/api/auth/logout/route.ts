import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { destroySession } from "@/lib/auth";

export async function POST() {
  await destroySession();
  // Do not leave the prior account's opaque shop cart token in a shared browser.
  // A fresh anonymous token is created by the next storefront mutation/read that
  // needs one; signed-in users are re-bound to their own canonical server cart.
  const jar = await cookies();
  jar.delete("ff_shop");
  return NextResponse.json({ data: { ok: true } });
}
