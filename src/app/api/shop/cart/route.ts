import { z } from "zod";
import { addCartItem, clearCart, findActiveCart, getCartDTO, setCartItemQuantity } from "@/lib/shop/cart";
import { cartContext, publicShopContext } from "@/lib/shop/public-context";
import { publicApiError, publicJson } from "@/lib/shop/public-api";
import { decorateCartForStorefront } from "@/lib/shop/storefront";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

const addSchema = z.object({
  productId: z.number().int().positive(),
  variantId: z.number().int().positive().nullable().optional(),
  quantity: z.number().int().min(1).max(99).default(1),
});
const patchSchema = z.object({
  itemId: z.number().int().positive(),
  quantity: z.number().int().min(0).max(99),
});
const deleteSchema = z.object({ itemId: z.number().int().positive().optional() });

async function body(request: Request): Promise<unknown> {
  try {
    return await readBoundedJson(request);
  } catch {
    return {};
  }
}

async function responseCart(request: Request) {
  // GET is a read. It must not mint anonymous tokens or insert persistent cart
  // rows for cookieless bots; only mutating add/update/delete operations create
  // a cart. Existing customer carts are still returned normally.
  const context = await publicShopContext(request, { createToken: false });
  const cart = findActiveCart({ token: context.anonymousToken, userId: context.user?.id ?? null });
  const dto = cart
    ? getCartDTO(cart.id)
    : {
        id: 0,
        currency: context.preference.currency,
        items: [],
        unavailableItems: [],
        subtotal: { amountMinor: 0, currency: context.preference.currency },
      };
  return publicJson({ cart: decorateCartForStorefront(dto, context.preference) });
}

export async function GET(request: Request) {
  try {
    return await responseCart(request);
  } catch (error) {
    return publicApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const input = addSchema.parse(await body(request));
    const context = await cartContext(request);
    addCartItem({
      cartId: context.cart.id,
      productId: input.productId,
      variantId: input.variantId ?? null,
      quantity: input.quantity,
    });
    return publicJson({ cart: decorateCartForStorefront(getCartDTO(context.cart.id), context.preference) }, { status: 201 });
  } catch (error) {
    return publicApiError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const input = patchSchema.parse(await body(request));
    const context = await cartContext(request);
    setCartItemQuantity({ cartId: context.cart.id, itemId: input.itemId, quantity: input.quantity });
    return publicJson({ cart: decorateCartForStorefront(getCartDTO(context.cart.id), context.preference) });
  } catch (error) {
    return publicApiError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const input = deleteSchema.parse(await body(request));
    const context = await cartContext(request);
    if (input.itemId) {
      setCartItemQuantity({ cartId: context.cart.id, itemId: input.itemId, quantity: 0 });
    } else {
      clearCart(context.cart.id);
    }
    return publicJson({ cart: decorateCartForStorefront(getCartDTO(context.cart.id), context.preference) });
  } catch (error) {
    return publicApiError(error);
  }
}
