/** POST /api/public/shops/:slug/chat — one turn of the customer chat (Receptionist). */
import { defineEventHandler, readValidatedBody } from "h3";
import { z } from "zod";

import { getDb } from "../../../../../db/index.js";
import { normalizePhone } from "../../../../../domain/normalize.js";
import { loadPublicShop, publicDomain, rateLimit } from "../../../../../lib/public-api.js";
import { runReceptionistTurn } from "../../../../../receptionist/chat.js";

const Body = z.strictObject({
  customer: z.strictObject({ name: z.string().min(2).max(80), phone: z.string().max(20) }),
  message: z.string().min(1).max(1000),
  /** Earlier turns, as returned by this endpoint. Validated again in runReceptionistTurn. */
  history: z.array(z.unknown()).max(60).default([]),
});

export default defineEventHandler(async (event) => {
  rateLimit(event, "chat", 30, 10 * 60_000);
  const shop = await loadPublicShop(event);
  const body = await readValidatedBody(event, Body);
  return publicDomain(async () => {
    const phone = normalizePhone(body.customer.phone);
    return runReceptionistTurn(getDb(), {
      shop: { orgId: shop.orgId, name: shop.name, vertical: shop.vertical },
      customer: { name: body.customer.name.trim(), phone },
      channel: "web",
      message: body.message,
      history: body.history,
    });
  });
});
