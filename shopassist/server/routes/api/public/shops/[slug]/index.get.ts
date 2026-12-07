/** GET /api/public/shops/:slug — customer-facing shop profile (no settings). */
import { defineEventHandler } from "h3";

import { getDb } from "../../../../../db/index.js";
import { getPublicShopView } from "../../../../../domain/public.js";
import { loadPublicShop, publicDomain, rateLimit } from "../../../../../lib/public-api.js";

export default defineEventHandler(async (event) => {
  rateLimit(event, "shop", 120, 60_000);
  const shop = await loadPublicShop(event);
  return publicDomain(() => getPublicShopView(getDb(), shop.orgId));
});
