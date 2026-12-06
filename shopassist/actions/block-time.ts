import { defineAction } from "@agent-native/core/action";
import { z } from "zod";

import { getDb } from "../server/db/index.js";
import { addClosure } from "../server/domain/shop.js";
import { domain, requireOwner } from "./_lib/owner.js";

export default defineAction({
  description:
    "Block time so no new bookings land in it: a holiday for the whole shop (omit resourceId) or leave/break for one stylist/bay. Existing bookings are NOT cancelled; check list-appointments and handle them.",
  schema: z.object({
    startsAt: z.string().datetime({ offset: true }).describe("Start, ISO 8601 with offset, e.g. 2027-01-04T10:00:00+05:30"),
    endsAt: z.string().datetime({ offset: true }).describe("End (exclusive), ISO 8601 with offset"),
    resourceId: z.string().optional().describe("Stylist/bay id; omit to close the shop"),
    reason: z.string().max(200).optional().describe('e.g. "Diwali", "Riya on leave"'),
  }),
  searchHints: ["holiday", "leave", "closed", "day off", "block calendar"],
  mcpTool: false, // POC: MCP exposure decided with the external-agent review
  run: async (args, ctx) => {
    const owner = requireOwner(ctx);
    return domain(() =>
      addClosure(getDb(), {
        orgId: owner.orgId,
        actor: owner.actor,
        startsAt: new Date(args.startsAt),
        endsAt: new Date(args.endsAt),
        resourceId: args.resourceId,
        reason: args.reason,
      }),
    );
  },
});
