import { defineAction } from "@agent-native/core/action";
import { z } from "zod";

import { getDb } from "../server/db/index.js";
import { getShopOverview } from "../server/domain/shop.js";
import { requireUser } from "./_lib/owner.js";

export default defineAction({
  description:
    "The current shop's setup: profile, location, contacts, services (id, duration, ₹ price, who offers it), stylists/bays, weekly hours (weekday 0=Sunday), upcoming closures and booking preferences. Returns shop: null when not set up yet.",
  schema: z.object({}),
  http: { method: "GET" },
  readOnly: true,
  mcpTool: false, // POC: MCP exposure decided with the external-agent review
  run: async (_args, ctx) => {
    const { orgId } = requireUser(ctx);
    if (!orgId) return { shop: null };
    const overview = await getShopOverview(getDb(), orgId);
    return overview ?? { shop: null };
  },
});
