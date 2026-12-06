import { defineAction, fail } from "@agent-native/core/action";
import { createOrganization, setActiveOrgId } from "@agent-native/core/org";
import { z } from "zod";

import { getDb } from "../server/db/index.js";
import { createShop, getShopForOrg } from "../server/domain/shop.js";
import { domain, requireUser } from "./_lib/owner.js";

export default defineAction({
  description:
    "Create the signed-in owner's shop (salon or garage) with starter services, stylists/bays, opening hours and booking preferences that can be edited afterwards. Creates the shop's team/organization if none is active.",
  schema: z.object({
    vertical: z.enum(["salon", "garage"]).describe('"salon" (books stylists) or "garage" (books service bays, needs vehicle details)'),
    name: z.string().min(2).max(80).describe('Shop name, e.g. "Glamour Studio"'),
    city: z.string().max(60).optional().describe("City, e.g. Pune"),
    address: z.string().max(200).optional().describe("Street address"),
    pincode: z.string().regex(/^\d{6}$/).optional().describe("6-digit PIN code"),
    staffNames: z.array(z.string().min(1).max(60)).max(20).optional().describe("Stylist or bay names; omit for 2 defaults"),
  }),
  mcpTool: false, // POC: MCP exposure decided with the external-agent review
  run: async (args, ctx) => {
    const user = requireUser(ctx);
    const db = getDb();
    let orgId = user.orgId;
    if (orgId && (await getShopForOrg(db, orgId))) {
      fail("This team already has a shop. Use update-shop to change it.", { errorCode: "already_set_up", statusCode: 409 });
    }
    if (!orgId) {
      const org = await createOrganization(args.name, user.userEmail, "owner");
      await setActiveOrgId(user.userEmail, org.id, "shopassist setup-shop");
      orgId = org.id;
    }
    const created = await domain(() =>
      createShop(db, {
        orgId: orgId!,
        vertical: args.vertical,
        name: args.name,
        city: args.city,
        address: args.address,
        pincode: args.pincode,
        resourceNames: args.staffNames,
        actor: user.actor,
      }),
    );
    return {
      id: created.shopId,
      slug: created.slug,
      shopCode: created.shopCode,
      message: `Shop created. Customers can book with code ${created.shopCode}.`,
    };
  },
});
