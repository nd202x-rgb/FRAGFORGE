import { z } from "zod";
import { createOrderFromCart, getPublicOrderForUser } from "@/lib/shop/orders";
import { cartContext } from "@/lib/shop/public-context";
import { publicApiError, publicJson } from "@/lib/shop/public-api";
import { sendDueEmails } from "@/lib/shop/email";
import { paymentDisabledState } from "@/lib/shop/payments/disabled";
import { checkoutPubliclyEnabled } from "@/lib/shop/payments";
import { requiredSingleLineString, singleLineString } from "@/lib/validation";
import { readBoundedJson } from "@/lib/http-body";

export const dynamic = "force-dynamic";

const checkoutSchema = z.object({
  customerName: requiredSingleLineString(2, 160).optional(),
  shippingAddress: z.object({
    fullName: requiredSingleLineString(2, 160),
    line1: requiredSingleLineString(2, 240),
    line2: singleLineString(240).default(""),
    city: requiredSingleLineString(1, 120),
    region: singleLineString(120).default(""),
    postalCode: singleLineString(40).default(""),
    countryCode: z.string().regex(/^[A-Z]{2}$/),
    phone: singleLineString(60).default(""),
  }),
  shippingRateId: z.number().int().positive().optional(),
  idempotencyKey: z.string().min(8).max(160),
  quoteHash: z.string().regex(/^[a-f0-9]{64}$/i),
});

export async function POST(request: Request) {
  try {
    // Real order creation is part of customer checkout and therefore remains
    // feature-disabled until an approved, tested hosted-payment path exists.
    // In particular SHOP_CHECKOUT_ENABLED alone is insufficient: the modular
    // provider itself must also be enabled after written approval and webhook,
    // refund, payout and live-pilot validation. This prevents abuse-created
    // permanently unpaid operational orders, outbox rows and supplier checklists.
    if (!checkoutPubliclyEnabled()) {
      return Response.json(
        {
          error: paymentDisabledState().reason,
          checkout: {
            enabled: false,
            orderCreation: "disabled_until_approved_tested_payment_provider",
          },
        },
        { status: 503, headers: { "Cache-Control": "no-store, private", Vary: "Cookie" } },
      );
    }
    const context = await cartContext(request);
    if (!context.user) {
      return Response.json({ error: "Sign in required before checkout" }, { status: 401, headers: { "Cache-Control": "no-store, private", Vary: "Cookie" } });
    }
    const input = checkoutSchema.parse(await readBoundedJson(request).catch(() => null));
    // The quote hash is validated inside the same immediate transaction that
    // creates the order. Doing it only here would leave a price-change race;
    // doing it before replay lookup would also break legitimate idempotent
    // retries after the cart has been converted.
    const result = createOrderFromCart({
      cartId: context.cart.id,
      userId: context.user.id,
      customerEmail: context.user.email,
      customerName: input.customerName ?? context.user.username,
      shippingAddress: input.shippingAddress,
      shippingRateId: input.shippingRateId,
      idempotencyKey: input.idempotencyKey,
      quoteHash: input.quoteHash.toLowerCase(),
    });

    // Notifications are queued atomically inside order creation. This post-commit
    // pass attempts real delivery only; without verified Resend configuration it
    // honestly marks rows disabled with the exact missing configuration.
    const emailDelivery = await sendDueEmails(4);
    const order = getPublicOrderForUser(result.orderNumber, context.user.id);
    if (!order) throw new Error("Order was recorded but could not be loaded");
    return publicJson(
      {
        order,
        idempotentReplay: result.idempotentReplay,
        payment: {
          enabled: true,
          status: "not_charged",
          message: "Order recorded. Continue to hosted provider checkout; payment is not captured or confirmed locally until signed webhook verification and server-to-server reconciliation.",
        },
        emailDelivery,
      },
      { status: result.idempotentReplay ? 200 : 201 },
    );
  } catch (error) {
    return publicApiError(error);
  }
}
