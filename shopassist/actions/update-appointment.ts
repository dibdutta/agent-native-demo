import { defineAction, fail } from "@agent-native/core/action";
import { z } from "zod";

import { getDb } from "../server/db/index.js";
import {
  cancelBooking,
  completeBooking,
  confirmBooking,
  markNoShow,
  rescheduleBooking,
} from "../server/domain/booking.js";
import { domain, requireOwner } from "./_lib/owner.js";

export default defineAction({
  description:
    'Change a booking: "confirm" (approve pending), "cancel", "complete", "no_show", or "reschedule" (needs startsAt; optional resourceId). Cancelling asks the owner to approve when the agent does it.',
  schema: z.object({
    id: z.string().min(1).describe("Appointment id"),
    change: z.enum(["confirm", "cancel", "complete", "no_show", "reschedule"]),
    startsAt: z.string().datetime({ offset: true }).optional().describe("New start for reschedule, ISO 8601 with offset"),
    resourceId: z.string().optional().describe("New stylist/bay for reschedule"),
  }),
  needsApproval: (args) => args.change === "cancel",
  searchHints: ["approve booking", "cancel booking", "move booking", "mark done", "no show"],
  mcpTool: false, // POC: MCP exposure decided with the external-agent review
  run: async (args, ctx) => {
    const owner = requireOwner(ctx);
    const db = getDb();
    const base = { orgId: owner.orgId, appointmentId: args.id, actor: owner.actor };
    const appt = await domain(async () => {
      switch (args.change) {
        case "confirm":
          return confirmBooking(db, base);
        case "cancel":
          return cancelBooking(db, base);
        case "complete":
          return completeBooking(db, base);
        case "no_show":
          return markNoShow(db, base);
        case "reschedule": {
          if (!args.startsAt) {
            fail("reschedule needs startsAt", { errorCode: "invalid_input", statusCode: 400 });
          }
          return rescheduleBooking(db, { ...base, startsAt: new Date(args.startsAt), resourceId: args.resourceId });
        }
      }
    });
    return {
      id: appt.id,
      status: appt.status,
      startsAt: appt.startsAt.toISOString(),
      resourceId: appt.resourceId,
    };
  },
});
