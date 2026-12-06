import { defineAction } from "@agent-native/core/action";
import { z } from "zod";

import { getDb } from "../server/db/index.js";
import { FUEL_TYPES } from "../server/db/schema.js";
import { createBooking } from "../server/domain/booking.js";
import { domain, requireOwner } from "./_lib/owner.js";

export default defineAction({
  description:
    "Book an appointment for a customer (phone/walk-in). startsAt must be a free slot from find-slots. Garages need vehicle.regNumber. Fails with slot_unavailable if taken; then offer other find-slots times.",
  schema: z.object({
    serviceId: z.string().min(1).describe("Service id"),
    startsAt: z.string().datetime({ offset: true }).describe("Slot start, ISO 8601 with offset"),
    resourceId: z.string().optional().describe("Stylist/bay id; omit for any free one"),
    customerPhone: z.string().min(10).max(16).describe("Mobile, e.g. 98765 43210 or +91…"),
    customerName: z.string().max(80).optional(),
    customerEmail: z.string().email().optional(),
    vehicle: z
      .object({
        regNumber: z.string().min(4).max(16).describe("e.g. MH12AB1234"),
        make: z.string().max(40).optional(),
        model: z.string().max(40).optional(),
        fuelType: z.enum(FUEL_TYPES).optional(),
      })
      .optional(),
    notes: z.string().max(1000).optional(),
  }),
  searchHints: ["walk-in", "new booking", "book customer"],
  mcpTool: false, // POC: MCP exposure decided with the external-agent review
  run: async (args, ctx) => {
    const owner = requireOwner(ctx);
    const appt = await domain(() =>
      createBooking(getDb(), {
        orgId: owner.orgId,
        serviceId: args.serviceId,
        startsAt: new Date(args.startsAt),
        resourceId: args.resourceId,
        customer: { phone: args.customerPhone, name: args.customerName, email: args.customerEmail },
        vehicle: args.vehicle,
        notes: args.notes,
        source: owner.actor.type === "agent" ? "agent" : "admin",
        actor: owner.actor,
      }),
    );
    return {
      id: appt.id,
      status: appt.status,
      startsAt: appt.startsAt.toISOString(),
      resourceId: appt.resourceId,
    };
  },
});
