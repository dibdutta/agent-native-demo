import { defineAction } from "@agent-native/core/action";
import { z } from "zod";

import { getDb } from "../server/db/index.js";
import { CONTACT_KINDS } from "../server/db/schema.js";
import { updateShop } from "../server/domain/shop.js";
import { domain, requireOwner } from "./_lib/owner.js";

export default defineAction({
  description:
    "Update the shop profile, address, public contacts and/or booking preferences. Send only the sections and fields to change; contacts replaces the whole list.",
  schema: z.object({
    profile: z
      .object({
        name: z.string().min(2).max(80).optional(),
        description: z.string().max(500).nullable().optional(),
        brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional().describe("Hex colour like #1F7A5C"),
      })
      .optional(),
    location: z
      .object({
        address: z.string().max(200).nullable().optional(),
        city: z.string().max(60).nullable().optional(),
        pincode: z.string().max(10).nullable().optional().describe("6-digit PIN code"),
        mapUrl: z.string().max(500).nullable().optional().describe("https link from Google Maps → Share"),
      })
      .optional(),
    preferences: z
      .object({
        autoConfirm: z.boolean().optional().describe("true: bookings confirm instantly; false: owner approves each"),
        minNoticeMin: z.number().int().min(0).max(10080).optional().describe("Minimum minutes between now and a booking"),
        maxAdvanceDays: z.number().int().min(1).max(365).optional().describe("How many days ahead customers can book"),
        slotIntervalMin: z.number().int().min(5).max(240).optional().describe("Start-time grid in minutes"),
        cancelCutoffMin: z.number().int().min(0).max(10080).optional().describe("Customers can't cancel within this many minutes"),
        holdMinutes: z.number().int().min(1).max(60).optional(),
        reminderOffsetsMin: z.array(z.number().int().min(15).max(10080)).max(3).optional().describe("Reminder times in minutes before, e.g. [1440, 120]"),
        channels: z.array(z.enum(["whatsapp", "email"])).max(2).optional(),
      })
      .optional(),
    contacts: z
      .array(
        z.object({
          kind: z.enum(CONTACT_KINDS),
          value: z.string().min(1).max(200).describe("phone/whatsapp: mobile or landline; website: domain or URL; instagram: handle"),
          label: z.string().max(60).optional().describe("e.g. Front desk, Owner"),
        }),
      )
      .max(20)
      .optional()
      .describe("Full replacement list of public contacts shown to customers; read current ones with get-shop first"),
  }),
  mcpTool: false, // POC: MCP exposure decided with the external-agent review
  run: async (args, ctx) => {
    const owner = requireOwner(ctx);
    const overview = await domain(() => updateShop(getDb(), { orgId: owner.orgId, actor: owner.actor, ...args }));
    return { id: overview?.shop.id ?? null, message: "Shop updated." };
  },
});
