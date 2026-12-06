import { defineAction, fail } from "@agent-native/core/action";
import { z } from "zod";

import { getDb } from "../server/db/index.js";
import { listBookings } from "../server/domain/booking.js";
import { requireOwner } from "./_lib/owner.js";

const STATUSES = ["held", "pending", "confirmed", "completed", "cancelled", "no_show", "expired"] as const;

export default defineAction({
  description:
    "Bookings starting in a time range (max 31 days), with customer, phone, service, stylist/bay, vehicle and status. Filter by status if needed.",
  schema: z.object({
    from: z.string().datetime({ offset: true }).describe("Range start, ISO 8601 with offset"),
    to: z.string().datetime({ offset: true }).describe("Range end (exclusive), ISO 8601 with offset"),
    status: z.array(z.enum(STATUSES)).max(7).optional().describe("Only these statuses; omit for all"),
  }),
  http: { method: "GET" },
  readOnly: true,
  searchHints: ["schedule", "today's bookings", "calendar", "appointments"],
  mcpTool: false, // POC: MCP exposure decided with the external-agent review
  run: async (args, ctx) => {
    const owner = requireOwner(ctx);
    const from = new Date(args.from);
    const to = new Date(args.to);
    if (!(to > from) || to.getTime() - from.getTime() > 31 * 24 * 3600_000) {
      fail("Use a range of up to 31 days with to after from.", { errorCode: "invalid_input", statusCode: 400 });
    }
    const rows = await listBookings(getDb(), { orgId: owner.orgId, from, to, status: args.status, limit: 500 });
    return {
      appointments: rows.map((r) => ({
        id: r.id,
        status: r.status,
        source: r.source,
        startsAt: r.startsAt.toISOString(),
        endsAt: r.endsAt.toISOString(),
        service: r.serviceName,
        resource: r.resourceName,
        customerName: r.customerName,
        customerPhone: r.customerPhone,
        vehicleReg: r.vehicleReg,
        notes: r.notes,
      })),
    };
  },
});
