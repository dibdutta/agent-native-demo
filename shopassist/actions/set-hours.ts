import { defineAction } from "@agent-native/core/action";
import { z } from "zod";

import { getDb } from "../server/db/index.js";
import { setWeeklyHours } from "../server/domain/shop.js";
import { domain, requireOwner } from "./_lib/owner.js";

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$|^24:00$/;

export default defineAction({
  description:
    "Replace weekly opening hours: the whole shop (omit resourceId) or one stylist/bay's own hours. Days left out are closed. For a stylist/bay, an empty list means 'follow shop hours'. Times are shop-local HH:MM.",
  schema: z.object({
    resourceId: z.string().optional().describe("Stylist/bay id; omit for shop hours"),
    hours: z
      .array(
        z.object({
          weekday: z.number().int().min(0).max(6).describe("0=Sunday … 6=Saturday"),
          startTime: z.string().regex(HHMM).describe("HH:MM local"),
          endTime: z.string().regex(HHMM).describe("HH:MM local, after startTime"),
        }),
      )
      .max(28),
  }),
  searchHints: ["opening hours", "timings", "weekly off", "shift"],
  mcpTool: false, // POC: MCP exposure decided with the external-agent review
  run: async (args, ctx) => {
    const owner = requireOwner(ctx);
    return domain(() => setWeeklyHours(getDb(), { orgId: owner.orgId, actor: owner.actor, ...args }));
  },
});
