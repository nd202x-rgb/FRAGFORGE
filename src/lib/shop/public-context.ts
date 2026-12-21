import "server-only";

import { getOrCreateCart } from "./cart";
import { getShopIdentity, readShopPreferences, replaceShopTokenCookie } from "./identity";

export async function publicShopContext(request: Request, options: { createToken?: boolean } = {}) {
  const [identity, preference] = await Promise.all([
    getShopIdentity(request, options),
    readShopPreferences(),
  ]);
  return { identity, preference, user: identity.user, anonymousToken: identity.anonymousToken };
}

/**
 * Loads/creates the server-side cart bound to the opaque shop token and signed-in
 * user. If login merging selects the account cart, the browser cookie is rotated
 * to that cart's token so subsequent requests use one canonical server cart.
 */
export async function cartContext(request: Request) {
  const context = await publicShopContext(request, { createToken: true });
  const cart = getOrCreateCart({
    token: context.anonymousToken,
    userId: context.user?.id ?? null,
    // getOrCreateCart resolves the canonical active selling currency server-side.
    currency: "USD",
  });
  if (cart.token !== context.anonymousToken) await replaceShopTokenCookie(request, cart.token);
  return { ...context, cart };
}
