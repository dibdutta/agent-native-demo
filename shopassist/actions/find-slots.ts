import { defineAction } from "@agent-native/core/action";
import { z } from "zod";

import { getDb } from "../server/db/index.js";
import { getAvailableSlots } from "../server/domain/booking.js";
import { addDays } from "../server/domain/time.js";
import { domain, requireOwner } from "./_lib/owner.js";

export default defineAction({
  description:
    "Free start times for a service from a shop-local date (up to 7 days), respecting hours, closures, buffers, notice and existing bookings. Each slot lists the free stylist/bay ids.",
  schema: z.object({
    serviceId: z.string().min(1).describe("Service id from get-shop"),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("First shop-local date, YYYY-MM-DD"),
    days: z.number().int().min(1).max(7).default(1).describe("How many days to search; default 1"),
    resourceId: z.string().optional().describe("Only this stylist/bay"),
  }),
  http: { method: "GET" },
  readOnly: true,
  searchHints: ["availability", "free slots", "when can"],
  mcpTool: false, // POC: MCP exposure decided with the external-agent review
  run: async (args, ctx) => {
    const owner = requireOwner(ctx);
    const result = await domain(() =>
      getAvailableSlots(getDb(), {
        orgId: owner.orgId,
        serviceId: args.serviceId,
        fromDate: args.date,
        toDate: addDays(args.date, args.days - 1),
        resourceId: args.resourceId,
      }),
    );
    return {
      locations: result.map((l) => ({
        locationId: l.locationId,
        timeZone: l.timeZone,
        slots: l.slots.slice(0, 200).map((s) => ({
          startsAt: s.startsAt.toISOString(),
          endsAt: s.endsAt.toISOString(),
          resourceIds: s.resourceIds,
        })),
      })),
    };
  },
});
