/**
 * POST /api/public/shops/:slug/chat — one turn of the customer chat (Receptionist).
 *
 * Identity:
 * - With a valid private booking link token (Authorization: Bearer <token>),
 *   the customer is the token's customer and may see/cancel their own bookings.
 * - Without one, the visitor's typed name/number is used for booking only.
 * When the chat completes a booking, a private link token is returned.
 */
import { HTTPError, defineEventHandler, readValidatedBody } from "h3";
import { z } from "zod";

import { getDb } from "../../../../../db/index.js";
import { customerIdForPhone, issueCustomerToken, resolveCustomerToken } from "../../../../../domain/customer-access.js";
import { normalizePhone } from "../../../../../domain/normalize.js";
import { customerTokenFrom, loadPublicShop, publicDomain, rateLimit } from "../../../../../lib/public-api.js";
import { runReceptionistTurn } from "../../../../../receptionist/chat.js";

const Body = z.strictObject({
  customer: z.strictObject({ name: z.string().min(2).max(80), phone: z.string().max(20) }).optional(),
  message: z.string().min(1).max(1000),
  /** Earlier turns, as returned by this endpoint. Validated again in runReceptionistTurn. */
  history: z.array(z.unknown()).max(80).default([]),
});

export default defineEventHandler(async (event) => {
  rateLimit(event, "chat", 30, 10 * 60_000);
  const shop = await loadPublicShop(event);
  const body = await readValidatedBody(event, Body);
  const db = getDb();
  return publicDomain(async () => {
    const who = await resolveCustomerToken(db, shop.orgId, customerTokenFrom(event));
    let customer: { name: string; phone: string };
    if (who) {
      customer = { name: who.name ?? body.customer?.name ?? "there", phone: who.phoneE164 };
    } else if (body.customer) {
      customer = { name: body.customer.name.trim(), phone: normalizePhone(body.customer.phone) };
    } else {
      throw new HTTPError({ status: 400, message: "Enter your name and mobile number to start." });
    }
    const turn = await runReceptionistTurn(db, {
      shop: { orgId: shop.orgId, name: shop.name, vertical: shop.vertical },
      customer,
      channel: "web",
      verified: Boolean(who),
      message: body.message,
      history: body.history,
    });
    let accessToken: string | null = null;
    if (turn.booking && !who) {
      const customerId = await customerIdForPhone(db, shop.orgId, customer.phone);
      if (customerId) accessToken = await issueCustomerToken(db, shop.orgId, customerId);
    }
    return {
      reply: turn.reply,
      booking: turn.booking,
      history: turn.history,
      accessToken,
      verified: Boolean(who),
    };
  });
});
