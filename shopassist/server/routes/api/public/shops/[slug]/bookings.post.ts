/** POST /api/public/shops/:slug/bookings — book from the public page. */
import { defineEventHandler, readValidatedBody } from "h3";
import { z } from "zod";

import { getDb } from "../../../../../db/index.js";
import { bookPublic } from "../../../../../domain/public.js";
import { loadPublicShop, publicDomain, rateLimit } from "../../../../../lib/public-api.js";

const Body = z.strictObject({
  serviceId: z.string().min(1).max(64),
  startsAt: z.string().datetime({ offset: true }),
  resourceId: z.string().min(1).max(64).optional(),
  name: z.string().max(80),
  phone: z.string().max(20),
  vehicle: z
    .strictObject({
      regNumber: z.string().max(16),
      make: z.string().max(40).optional(),
      model: z.string().max(40).optional(),
    })
    .optional(),
  notes: z.string().max(300).optional(),
  /** Honeypot: hidden from people, bots fill it in. */
  website: z.string().max(200).optional(),
});

export default defineEventHandler(async (event) => {
  rateLimit(event, "book", 10, 10 * 60_000);
  const shop = await loadPublicShop(event);
  const { website, ...input } = await readValidatedBody(event, Body);
  if (website) return { ok: true }; // quietly drop bot submissions
  const { booking, accessToken } = await publicDomain(() => bookPublic(getDb(), shop.orgId, input));
  return { ok: true, booking, accessToken };
});
