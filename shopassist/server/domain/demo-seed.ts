/**
 * Demo data for local development and tests: one salon, one garage.
 * Idempotent per org (skips if the org already has a shop).
 */
import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";

import * as schema from "../db/schema.js";
import type { Db } from "./booking.js";

type Vertical = schema.Vertical;

interface ServiceSeed {
  name: string;
  durationMin: number;
  priceRupees: number | null;
  bufferAfterMin?: number;
}

const TEMPLATES: Record<
  Vertical,
  {
    name: string;
    slug: string;
    shopCode: string;
    description: string;
    resourceKind: "staff" | "bay";
    resourceNames: string[];
    services: ServiceSeed[];
    /** weekday → [start, end]; missing weekday = closed */
    hours: Record<number, [string, string]>;
  }
> = {
  salon: {
    name: "Glamour Studio",
    slug: "glamour-studio",
    shopCode: "GLAM42",
    description: "Unisex salon: haircuts, colour, grooming and bridal packages.",
    resourceKind: "staff",
    resourceNames: ["Riya", "Arjun"],
    services: [
      { name: "Haircut (Men)", durationMin: 30, priceRupees: 300, bufferAfterMin: 10 },
      { name: "Haircut (Women)", durationMin: 45, priceRupees: 600, bufferAfterMin: 15 },
      { name: "Beard Trim", durationMin: 15, priceRupees: 150 },
      { name: "Hair Colour", durationMin: 90, priceRupees: 1800, bufferAfterMin: 15 },
    ],
    // Many Indian salons close on Tuesday.
    hours: { 0: ["10:00", "20:00"], 1: ["10:00", "20:00"], 3: ["10:00", "20:00"], 4: ["10:00", "20:00"], 5: ["10:00", "20:00"], 6: ["10:00", "21:00"] },
  },
  garage: {
    name: "Sharma Auto Works",
    slug: "sharma-auto-works",
    shopCode: "SHARMA7",
    description: "Multi-brand car service, repairs, AC and denting-painting.",
    resourceKind: "bay",
    resourceNames: ["Bay 1", "Bay 2"],
    services: [
      { name: "General Service", durationMin: 240, priceRupees: 2999 },
      { name: "Inspection / Diagnosis", durationMin: 60, priceRupees: 0 },
      { name: "AC Service", durationMin: 120, priceRupees: 1499 },
      { name: "Wheel Alignment & Balancing", durationMin: 60, priceRupees: 799 },
    ],
    hours: { 1: ["09:00", "19:00"], 2: ["09:00", "19:00"], 3: ["09:00", "19:00"], 4: ["09:00", "19:00"], 5: ["09:00", "19:00"], 6: ["09:00", "19:00"] },
  },
};

export async function seedDemoShop(
  db: Db,
  args: { orgId: string; vertical: Vertical; slugSuffix?: string },
) {
  const t = TEMPLATES[args.vertical];
  const [existing] = await db
    .select({ id: schema.shops.id })
    .from(schema.shops)
    .where(eq(schema.shops.orgId, args.orgId))
    .limit(1);
  if (existing) return { shopId: existing.id, created: false as const };

  const { orgId } = args;
  const suffix = args.slugSuffix ?? "";
  const shopId = randomUUID();
  const locationId = randomUUID();
  const resourceRows = t.resourceNames.map((name) => ({ id: randomUUID(), name }));
  const serviceRows = t.services.map((s) => ({ ...s, id: randomUUID() }));
  const resourceIds = resourceRows.map((r) => r.id);
  const serviceIds = serviceRows.map((s) => s.id);

  await db.transaction(async (tx) => {
    await tx.insert(schema.shops).values({
      id: shopId,
      orgId,
      name: t.name,
      slug: `${t.slug}${suffix}`,
      shopCode: `${t.shopCode}${suffix.replace(/[^a-z0-9]/gi, "").toUpperCase()}`.slice(0, 12),
      vertical: args.vertical,
      description: t.description,
    });
    await tx.insert(schema.locations).values({
      id: locationId,
      orgId,
      name: "Main branch",
      address: args.vertical === "salon" ? "12 FC Road, Shivajinagar" : "Plot 7, MIDC Bhosari",
      city: "Pune",
      pincode: args.vertical === "salon" ? "411005" : "411026",
      timezone: "Asia/Kolkata",
    });
    await tx.insert(schema.shopContacts).values([
      { id: randomUUID(), orgId, locationId, kind: "phone", value: "+919800000001", label: "Front desk" },
      { id: randomUUID(), orgId, kind: "email", value: `hello@${t.slug}.example`, label: "Email" },
    ]);
    await tx.insert(schema.services).values(
      serviceRows.map((s) => ({
        id: s.id,
        orgId,
        name: s.name,
        durationMin: s.durationMin,
        pricePaise: s.priceRupees === null ? null : s.priceRupees * 100,
        bufferAfterMin: s.bufferAfterMin ?? 0,
      })),
    );
    await tx.insert(schema.resources).values(
      resourceRows.map((r) => ({
        id: r.id,
        orgId,
        locationId,
        kind: t.resourceKind,
        name: r.name,
      })),
    );
    await tx.insert(schema.resourceServices).values(
      resourceIds.flatMap((resourceId) => serviceIds.map((serviceId) => ({ orgId, resourceId, serviceId }))),
    );
    await tx.insert(schema.availabilityRules).values(
      Object.entries(t.hours).map(([weekday, [startTime, endTime]]) => ({
        id: randomUUID(),
        orgId,
        locationId,
        resourceId: null,
        weekday: Number(weekday),
        startTime,
        endTime,
      })),
    );
    await tx.insert(schema.bookingPreferences).values({
      orgId,
      autoConfirm: args.vertical === "salon",
      minNoticeMin: args.vertical === "salon" ? 60 : 120,
      slotIntervalMin: args.vertical === "salon" ? 15 : 60,
    });
  });

  return { shopId, locationId, resourceIds, serviceIds, created: true as const };
}
