import { defineAction } from "@agent-native/core/action";
import { and, desc, eq, ilike, or } from "drizzle-orm";
import { z } from "zod";

import { getDb, schema } from "../server/db/index.js";
import { requireOwner } from "./_lib/owner.js";

export default defineAction({
  description: "Search the shop's customers by name or phone digits (max 50 results, most recent first).",
  schema: z.object({
    query: z.string().max(60).optional().describe("Name or part of the phone number; omit for recent customers"),
  }),
  http: { method: "GET" },
  readOnly: true,
  mcpTool: false, // POC: MCP exposure decided with the external-agent review
  run: async (args, ctx) => {
    const owner = requireOwner(ctx);
    const { customers } = schema;
    const q = args.query?.trim();
    const digits = q?.replace(/\D/g, "");
    const rows = await getDb()
      .select({
        id: customers.id,
        name: customers.name,
        phone: customers.phoneE164,
        email: customers.email,
        whatsappOptIn: customers.whatsappOptInAt,
      })
      .from(customers)
      .where(
        and(
          eq(customers.orgId, owner.orgId),
          q
            ? or(
                ilike(customers.name, `%${q.replace(/[%_\\]/g, "\\$&")}%`),
                digits && digits.length >= 3 ? ilike(customers.phoneE164, `%${digits}%`) : undefined,
              )
            : undefined,
        ),
      )
      .orderBy(desc(customers.updatedAt))
      .limit(50);
    return {
      customers: rows.map((c) => ({ ...c, whatsappOptIn: c.whatsappOptIn !== null })),
    };
  },
});
