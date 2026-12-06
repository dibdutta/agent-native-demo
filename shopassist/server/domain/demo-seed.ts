/**
 * Demo data for local development and tests: one salon, one garage.
 * Uses the same createShop() path as real onboarding.
 * Idempotent per org (skips if the org already has a shop).
 */
import { randomUUID } from "node:crypto";

import * as schema from "../db/schema.js";
import type { Db } from "./booking.js";
import { createShop, getShopForOrg } from "./shop.js";

const DEMO = {
  salon: {
    name: "Glamour Studio",
    slug: "glamour-studio",
    shopCode: "GLAM42",
    address: "12 FC Road, Shivajinagar",
    pincode: "411005",
    resourceNames: ["Riya", "Arjun"],
  },
  garage: {
    name: "Sharma Auto Works",
    slug: "sharma-auto-works",
    shopCode: "SHARMA7",
    address: "Plot 7, MIDC Bhosari",
    pincode: "411026",
    resourceNames: ["Bay 1", "Bay 2"],
  },
} as const;

export async function seedDemoShop(
  db: Db,
  args: { orgId: string; vertical: schema.Vertical; slugSuffix?: string },
) {
  const existing = await getShopForOrg(db, args.orgId);
  if (existing) return { shopId: existing.id, created: false as const };

  const d = DEMO[args.vertical];
  const suffix = args.slugSuffix ?? "";
  const created = await createShop(db, {
    orgId: args.orgId,
    vertical: args.vertical,
    name: d.name,
    slug: `${d.slug}${suffix}`,
    shopCode: `${d.shopCode}${suffix.replace(/[^a-z0-9]/gi, "").toUpperCase()}`.slice(0, 12),
    city: "Pune",
    address: d.address,
    pincode: d.pincode,
    resourceNames: [...d.resourceNames],
    actor: { type: "system", ref: "demo-seed" },
  });
  await db.insert(schema.shopContacts).values([
    { id: randomUUID(), orgId: args.orgId, kind: "phone", value: "+919800000001", label: "Front desk" },
    { id: randomUUID(), orgId: args.orgId, kind: "email", value: `hello@${d.slug}.example`, label: "Email" },
  ]);
  return { ...created, created: true as const };
}
