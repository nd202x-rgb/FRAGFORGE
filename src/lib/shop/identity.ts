import "server-only";

import { cookies } from "next/headers";
import { getCurrentUser, isSecureRequest, type AuthUser } from "../auth";
import { getDb } from "../db";
import { createCartToken, mergeAnonymousShopState } from "./cart";

export const SHOP_TOKEN_COOKIE = "ff_shop";
export const SHOP_COUNTRY_COOKIE = "ff_country";
export const SHOP_CURRENCY_COOKIE = "ff_currency";
const SHOP_COOKIE_MAX_AGE = 180 * 24 * 60 * 60;

export interface ShopIdentity {
  user: AuthUser | null;
  anonymousToken: string | null;
  tokenCreated: boolean;
}

function cookieOptions(request: Request, maxAge = SHOP_COOKIE_MAX_AGE) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure: isSecureRequest(request),
    maxAge,
  };
}

/**
 * Returns the signed-in user plus the opaque anonymous shop token. Token
 * creation must happen only in Route Handlers/Server Actions because Next.js
 * correctly forbids cookie writes during Server Component rendering.
 */
export async function getShopIdentity(
  request: Request,
  options: { createToken?: boolean } = {},
): Promise<ShopIdentity> {
  const jar = await cookies();
  const user = await getCurrentUser();
  let anonymousToken = jar.get(SHOP_TOKEN_COOKIE)?.value ?? null;
  let tokenCreated = false;
  if (!anonymousToken && options.createToken) {
    anonymousToken = createCartToken();
    jar.set(SHOP_TOKEN_COOKIE, anonymousToken, cookieOptions(request));
    tokenCreated = true;
  }
  if (user && anonymousToken) {
    mergeAnonymousShopState(user.id, anonymousToken, getDb());
  }
  return { user, anonymousToken, tokenCreated };
}

export async function replaceShopTokenCookie(request: Request, token: string): Promise<void> {
  const jar = await cookies();
  jar.set(SHOP_TOKEN_COOKIE, token, cookieOptions(request));
}

export async function readShopPreferences(): Promise<{ countryCode: string | null; currency: string }> {
  const jar = await cookies();
  const rawCountry = jar.get(SHOP_COUNTRY_COOKIE)?.value?.trim().toUpperCase() ?? "";
  const rawCurrency = jar.get(SHOP_CURRENCY_COOKIE)?.value?.trim().toUpperCase() ?? "";
  return {
    countryCode: /^[A-Z]{2}$/.test(rawCountry) ? rawCountry : null,
    currency: /^[A-Z]{3}$/.test(rawCurrency) ? rawCurrency : "USD",
  };
}

export async function writeShopPreferences(
  request: Request,
  preference: { countryCode: string | null; currency: string },
): Promise<void> {
  const jar = await cookies();
  if (preference.countryCode) {
    jar.set(SHOP_COUNTRY_COOKIE, preference.countryCode, cookieOptions(request));
  } else {
    jar.delete(SHOP_COUNTRY_COOKIE);
  }
  jar.set(SHOP_CURRENCY_COOKIE, preference.currency, cookieOptions(request));
}
