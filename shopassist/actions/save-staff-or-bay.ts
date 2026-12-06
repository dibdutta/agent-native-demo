import { defineAction } from "@agent-native/core/action";
import { z } from "zod";

import { getDb } from "../server/db/index.js";
import { upsertResource } from "../server/domain/shop.js";
import { domain, requireOwner } from "./_lib/owner.js";

export default defineAction({
  description:
    "Add (omit id) or update a bookable stylist (salon) or service bay (garage). Set active:false to stop new bookings for them. serviceIds lists what they can do.",
  schema: z.object({
    id: z.string().optional().describe("Stylist/bay id from get-shop; omit to create"),
    name: z.string().min(1).max(60).optional(),
    active: z.boolean().optional(),
    serviceIds: z.array(z.string()).max(200).optional().describe("Service ids; omit to keep (or all, when creating)"),
  }),
  searchHints: ["stylist", "staff", "bay", "mechanic", "add employee"],
  mcpTool: false, // POC: MCP exposure decided with the external-agent review
  run: async (args, ctx) => {
    const owner = requireOwner(ctx);
    return domain(() => upsertResource(getDb(), { orgId: owner.orgId, actor: owner.actor, ...args }));
  },
});
