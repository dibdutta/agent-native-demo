/** POST /api/public/shops/:slug/my-bookings/cancel — cancel one of the link holder's bookings. */
import { HTTPError, defineEventHandler, readValidatedBody } from "h3";
import { z } from "zod";

import { getDb } from "../../../../../../db/index.js";
import { cancelMyBooking, listMyBookings, resolveCustomerToken } from "../../../../../../domain/customer-access.js";
import { customerTokenFrom, loadPublicShop, publicDomain, rateLimit } from "../../../../../../lib/public-api.js";

const Body = z.strictObject({ id: z.string().uuid() });

export default defineEventHandler(async (event) => {
  rateLimit(event, "my-bookings-cancel", 10, 10 * 60_000);
  const shop = await loadPublicShop(event);
  const db = getDb();
  const who = await resolveCustomerToken(db, shop.orgId, customerTokenFrom(event));
  if (!who) throw new HTTPError({ status: 401, message: "This booking link isn't valid for this shop anymore." });
  const { id } = await readValidatedBody(event, Body);
  return publicDomain(async () => {
    await cancelMyBooking(db, who, id);
    return listMyBookings(db, who);
  });
});
