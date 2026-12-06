import { defineAction } from "@agent-native/core/action";
import { z } from "zod";

import { getDb } from "../server/db/index.js";
import { removeClosure } from "../server/domain/shop.js";
import { domain, requireOwner } from "./_lib/owner.js";

export default defineAction({
  description: "Remove a blocked time (holiday/leave) by id from get-shop closures.",
  schema: z.object({ id: z.string().min(1).describe("Closure id") }),
  mcpTool: false, // POC: MCP exposure decided with the external-agent review
  run: async (args, ctx) => {
    const owner = requireOwner(ctx);
    return domain(() => removeClosure(getDb(), { orgId: owner.orgId, actor: owner.actor, id: args.id }));
  },
});
