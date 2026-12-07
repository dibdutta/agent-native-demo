/** GET /api/public/shops/:slug/slots?serviceId&date[&resourceId] — free start times. */
import { defineEventHandler, getValidatedQuery } from "h3";
import { z } from "zod";

import { getDb } from "../../../../../db/index.js";
import { findPublicSlots } from "../../../../../domain/public.js";
import { loadPublicShop, publicDomain, rateLimit } from "../../../../../lib/public-api.js";

const Query = z.strictObject({
  serviceId: z.string().min(1).max(64),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  resourceId: z.string().min(1).max(64).optional(),
});

export default defineEventHandler(async (event) => {
  rateLimit(event, "slots", 120, 60_000);
  const shop = await loadPublicShop(event);
  const q = await getValidatedQuery(event, Query);
  return publicDomain(() => findPublicSlots(getDb(), shop.orgId, q));
});
