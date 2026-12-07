/** GET /api/public/shops/:slug/my-bookings — the link holder's own bookings at this shop. */
import { HTTPError, defineEventHandler } from "h3";

import { getDb } from "../../../../../../db/index.js";
import { listMyBookings, resolveCustomerToken } from "../../../../../../domain/customer-access.js";
import { customerTokenFrom, loadPublicShop, publicDomain, rateLimit } from "../../../../../../lib/public-api.js";

export default defineEventHandler(async (event) => {
  rateLimit(event, "my-bookings", 60, 60_000);
  const shop = await loadPublicShop(event);
  const db = getDb();
  const who = await resolveCustomerToken(db, shop.orgId, customerTokenFrom(event));
  if (!who) throw new HTTPError({ status: 401, message: "This booking link isn't valid for this shop anymore." });
  return publicDomain(() => listMyBookings(db, who));
});
