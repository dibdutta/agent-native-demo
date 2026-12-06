import { defineAction } from "@agent-native/core/action";
import { z } from "zod";

import { getDb } from "../server/db/index.js";
import { upsertService } from "../server/domain/shop.js";
import { domain, requireOwner } from "./_lib/owner.js";

export default defineAction({
  description:
    "Create a service (omit id) or update one (give id; only sent fields change). Set active:false to stop offering it. resourceIds lists the stylists/bays that can do it.",
  schema: z.object({
    id: z.string().optional().describe("Service id from get-shop; omit to create"),
    name: z.string().min(1).max(80).optional(),
    description: z.string().max(500).nullable().optional(),
    durationMin: z.number().int().min(5).max(1440).optional().describe("Service time in minutes"),
    priceRupees: z.number().min(0).max(1_000_000).nullable().optional().describe("Price in ₹; null = price on inspection"),
    bufferAfterMin: z.number().int().min(0).max(240).optional().describe("Cleanup minutes after the service"),
    active: z.boolean().optional(),
    resourceIds: z.array(z.string()).max(100).optional().describe("Stylist/bay ids; omit to keep (or all, when creating)"),
  }),
  searchHints: ["price list", "add service", "change price", "menu"],
  mcpTool: false, // POC: MCP exposure decided with the external-agent review
  run: async (args, ctx) => {
    const owner = requireOwner(ctx);
    return domain(() => upsertService(getDb(), { orgId: owner.orgId, actor: owner.actor, ...args }));
  },
});
