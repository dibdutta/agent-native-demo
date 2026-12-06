/**
 * Shop management: setup from a vertical starter template, profile and
 * preferences, services, staff/bays, weekly hours and closures.
 *
 * Framework-independent like booking.ts: every function takes `db` and an
 * explicit `orgId` that the caller resolved from the signed-in session.
 */
import { randomInt, randomUUID } from "node:crypto";

import { and, asc, eq, gte, inArray, isNull } from "drizzle-orm";

import * as schema from "../db/schema.js";
import { type Actor, type Db, DEFAULT_PREFERENCES, getBookingPreferences } from "./booking.js";
import { BookingError } from "./errors.js";
import { normalizeContact, normalizeMapUrl, normalizePincode } from "./normalize.js";
import { assertTimeZone } from "./time.js";

const {
  availabilityExceptions,
  availabilityRules,
  bookingPreferences,
  locations,
  resourceServices,
  resources,
  services,
  shopContacts,
  shops,
  auditLog,
} = schema;

type Vertical = schema.Vertical;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Executor = Db | Tx;

// ---------------------------------------------------------------- starter templates

interface ServiceSeed {
  name: string;
  durationMin: number;
  priceRupees: number | null;
  bufferAfterMin?: number;
}

export interface StarterTemplate {
  resourceKind: "staff" | "bay";
  resourceNames: string[];
  services: ServiceSeed[];
  /** weekday (0 = Sunday) → [start, end]; missing weekday = closed */
  hours: Record<number, [string, string]>;
  preferences: Partial<typeof DEFAULT_PREFERENCES>;
}

export const STARTER_TEMPLATES: Record<Vertical, StarterTemplate> = {
  salon: {
    resourceKind: "staff",
    resourceNames: ["Stylist 1", "Stylist 2"],
    services: [
      { name: "Haircut (Men)", durationMin: 30, priceRupees: 300, bufferAfterMin: 10 },
      { name: "Haircut (Women)", durationMin: 45, priceRupees: 600, bufferAfterMin: 15 },
      { name: "Beard Trim", durationMin: 15, priceRupees: 150 },
      { name: "Hair Colour", durationMin: 90, priceRupees: 1800, bufferAfterMin: 15 },
    ],
    // Many Indian salons close on Tuesday.
    hours: {
      0: ["10:00", "20:00"],
      1: ["10:00", "20:00"],
      3: ["10:00", "20:00"],
      4: ["10:00", "20:00"],
      5: ["10:00", "20:00"],
      6: ["10:00", "21:00"],
    },
    preferences: { autoConfirm: true, minNoticeMin: 60, slotIntervalMin: 15 },
  },
  garage: {
    resourceKind: "bay",
    resourceNames: ["Bay 1", "Bay 2"],
    services: [
      { name: "General Service", durationMin: 240, priceRupees: 2999 },
      { name: "Inspection / Diagnosis", durationMin: 60, priceRupees: 0 },
      { name: "AC Service", durationMin: 120, priceRupees: 1499 },
      { name: "Wheel Alignment & Balancing", durationMin: 60, priceRupees: 799 },
    ],
    hours: {
      1: ["09:00", "19:00"],
      2: ["09:00", "19:00"],
      3: ["09:00", "19:00"],
      4: ["09:00", "19:00"],
      5: ["09:00", "19:00"],
      6: ["09:00", "19:00"],
    },
    preferences: { autoConfirm: false, minNoticeMin: 120, slotIntervalMin: 60 },
  },
};

// ---------------------------------------------------------------- setup

export function slugify(name: string): string {
  const slug = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return slug.length >= 3 ? slug : `shop-${slug || randomInt(1000, 9999)}`;
}

function shopCodeBase(name: string): string {
  const letters = name.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return (letters || "SHOP").slice(0, 6).padEnd(4, "X");
}

export interface CreateShopInput {
  orgId: string;
  vertical: Vertical;
  name: string;
  slug?: string | undefined;
  shopCode?: string | undefined;
  city?: string | undefined;
  address?: string | undefined;
  pincode?: string | undefined;
  timezone?: string | undefined;
  /** Override starter names (e.g. real stylist names). */
  resourceNames?: string[] | undefined;
  actor: Actor;
}

/** Create a shop for an org from its vertical's starter template. One shop per org. */
export async function createShop(db: Db, input: CreateShopInput) {
  const name = input.name.trim();
  if (name.length < 2 || name.length > 80) {
    throw new BookingError("invalid_input", "Shop name must be 2–80 characters", { field: "name" });
  }
  const timezone = input.timezone ?? "Asia/Kolkata";
  assertTimeZone(timezone);
  const t = STARTER_TEMPLATES[input.vertical];

  const [existing] = await db.select({ id: shops.id }).from(shops).where(eq(shops.orgId, input.orgId)).limit(1);
  if (existing) {
    throw new BookingError("invalid_input", "This account already has a shop", { shopId: existing.id });
  }

  const slug = await freeSlug(db, input.slug ? slugify(input.slug) : slugify(name));
  const shopCode = await freeShopCode(db, input.shopCode?.toUpperCase() ?? shopCodeBase(name));

  const { orgId } = input;
  const shopId = randomUUID();
  const locationId = randomUUID();
  const resourceRows = (input.resourceNames?.length ? input.resourceNames : t.resourceNames).map((n) => ({
    id: randomUUID(),
    name: n.trim().slice(0, 60),
  }));
  const serviceRows = t.services.map((s) => ({ ...s, id: randomUUID() }));

  await db.transaction(async (tx) => {
    await tx.insert(shops).values({ id: shopId, orgId, name, slug, shopCode, vertical: input.vertical });
    await tx.insert(locations).values({
      id: locationId,
      orgId,
      name: "Main branch",
      address: input.address ?? null,
      city: input.city ?? null,
      pincode: input.pincode ?? null,
      timezone,
    });
    await tx.insert(services).values(
      serviceRows.map((s) => ({
        id: s.id,
        orgId,
        name: s.name,
        durationMin: s.durationMin,
        pricePaise: s.priceRupees === null ? null : s.priceRupees * 100,
        bufferAfterMin: s.bufferAfterMin ?? 0,
      })),
    );
    await tx.insert(resources).values(
      resourceRows.map((r) => ({ id: r.id, orgId, locationId, kind: t.resourceKind, name: r.name })),
    );
    await tx.insert(resourceServices).values(
      resourceRows.flatMap((r) => serviceRows.map((s) => ({ orgId, resourceId: r.id, serviceId: s.id }))),
    );
    await tx.insert(availabilityRules).values(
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
    await tx.insert(bookingPreferences).values({ orgId, ...t.preferences });
    await audit(tx, orgId, input.actor, "create-shop", "shop", shopId, { vertical: input.vertical });
  });

  return {
    shopId,
    slug,
    shopCode,
    locationId,
    resourceIds: resourceRows.map((r) => r.id),
    serviceIds: serviceRows.map((s) => s.id),
  };
}

async function freeSlug(db: Executor, base: string): Promise<string> {
  for (let i = 1; i <= 50; i++) {
    const candidate = i === 1 ? base : `${base.slice(0, 40)}-${i}`;
    const [taken] = await db.select({ id: shops.id }).from(shops).where(eq(shops.slug, candidate)).limit(1);
    if (!taken) return candidate;
  }
  throw new BookingError("invalid_input", "Choose a different shop link", { field: "slug" });
}

async function freeShopCode(db: Executor, base: string): Promise<string> {
  const clean = base.replace(/[^A-Z0-9]/g, "").slice(0, 8).padEnd(4, "X");
  for (let i = 0; i < 50; i++) {
    const candidate = i === 0 && /^[A-Z0-9]{4,12}$/.test(base) ? base : `${clean}${randomInt(10, 99)}`;
    const [taken] = await db.select({ id: shops.id }).from(shops).where(eq(shops.shopCode, candidate)).limit(1);
    if (!taken) return candidate;
  }
  throw new BookingError("invalid_input", "Could not allocate a shop code");
}

// ---------------------------------------------------------------- read

export async function getShopForOrg(db: Executor, orgId: string) {
  const [shop] = await db.select().from(shops).where(eq(shops.orgId, orgId)).limit(1);
  return shop ?? null;
}

/** Everything the settings screen and the owner agent need, bounded. */
export async function getShopOverview(db: Executor, orgId: string, now = new Date()) {
  const shop = await getShopForOrg(db, orgId);
  if (!shop) return null;
  const [locs, contacts, svc, res, links, rules, closures, prefs] = await Promise.all([
    db.select().from(locations).where(eq(locations.orgId, orgId)).orderBy(asc(locations.createdAt)).limit(20),
    db.select().from(shopContacts).where(eq(shopContacts.orgId, orgId)).limit(50),
    db.select().from(services).where(eq(services.orgId, orgId)).orderBy(asc(services.name)).limit(200),
    db.select().from(resources).where(eq(resources.orgId, orgId)).orderBy(asc(resources.name)).limit(100),
    db.select().from(resourceServices).where(eq(resourceServices.orgId, orgId)).limit(5000),
    db.select().from(availabilityRules).where(eq(availabilityRules.orgId, orgId)).limit(500),
    db
      .select()
      .from(availabilityExceptions)
      .where(and(eq(availabilityExceptions.orgId, orgId), gte(availabilityExceptions.endsAt, now)))
      .orderBy(asc(availabilityExceptions.startsAt))
      .limit(100),
    getBookingPreferences(db, orgId),
  ]);
  return {
    shop: {
      id: shop.id,
      name: shop.name,
      slug: shop.slug,
      shopCode: shop.shopCode,
      vertical: shop.vertical,
      description: shop.description,
      brandColor: shop.brandColor,
    },
    locations: locs.map((l) => ({
      id: l.id,
      name: l.name,
      address: l.address,
      city: l.city,
      pincode: l.pincode,
      mapUrl: l.mapUrl,
      timezone: l.timezone,
      active: l.active,
    })),
    contacts: contacts.map((c) => ({ id: c.id, kind: c.kind, value: c.value, label: c.label, isPublic: c.isPublic })),
    services: svc.map((s) => ({
      id: s.id,
      name: s.name,
      description: s.description,
      durationMin: s.durationMin,
      priceRupees: s.pricePaise === null ? null : s.pricePaise / 100,
      bufferAfterMin: s.bufferAfterMin,
      active: s.active,
      resourceIds: links.filter((l) => l.serviceId === s.id).map((l) => l.resourceId),
    })),
    resources: res.map((r) => ({
      id: r.id,
      name: r.name,
      kind: r.kind,
      locationId: r.locationId,
      active: r.active,
      serviceIds: links.filter((l) => l.resourceId === r.id).map((l) => l.serviceId),
    })),
    hours: rules
      .map((r) => ({
        id: r.id,
        locationId: r.locationId,
        resourceId: r.resourceId,
        weekday: r.weekday,
        startTime: r.startTime,
        endTime: r.endTime,
      }))
      .sort((a, b) => a.weekday - b.weekday || a.startTime.localeCompare(b.startTime)),
    closures: closures.map((c) => ({
      id: c.id,
      locationId: c.locationId,
      resourceId: c.resourceId,
      startsAt: c.startsAt.toISOString(),
      endsAt: c.endsAt.toISOString(),
      reason: c.reason,
    })),
    preferences: prefs,
  };
}

// ---------------------------------------------------------------- update profile / preferences

export interface UpdateShopInput {
  orgId: string;
  actor: Actor;
  profile?:
    | {
        name?: string | undefined;
        description?: string | null | undefined;
        brandColor?: string | null | undefined;
      }
    | undefined;
  location?:
    | {
        address?: string | null | undefined;
        city?: string | null | undefined;
        pincode?: string | null | undefined;
        mapUrl?: string | null | undefined;
      }
    | undefined;
  preferences?: { [K in keyof typeof DEFAULT_PREFERENCES]?: (typeof DEFAULT_PREFERENCES)[K] | undefined } | undefined;
  /** Replaces the full public contact list when given. */
  contacts?: Array<{ kind: (typeof schema.CONTACT_KINDS)[number]; value: string; label?: string | undefined }> | undefined;
}

export async function updateShop(db: Db, input: UpdateShopInput) {
  const shop = await requireShop(db, input.orgId);
  const now = new Date();
  await db.transaction(async (tx) => {
    if (input.profile) {
      const p = input.profile;
      if (p.name !== undefined && (p.name.trim().length < 2 || p.name.length > 80)) {
        throw new BookingError("invalid_input", "Shop name must be 2–80 characters", { field: "name" });
      }
      if (p.brandColor && !/^#[0-9a-fA-F]{6}$/.test(p.brandColor)) {
        throw new BookingError("invalid_input", "Brand colour must look like #1F7A5C", { field: "brandColor" });
      }
      await tx
        .update(shops)
        .set({
          ...(p.name !== undefined ? { name: p.name.trim() } : {}),
          ...(p.description !== undefined ? { description: p.description?.slice(0, 500) ?? null } : {}),
          ...(p.brandColor !== undefined ? { brandColor: p.brandColor } : {}),
          updatedAt: now,
        })
        .where(eq(shops.id, shop.id));
    }
    if (input.location) {
      const l = input.location;
      const blankToNull = (v: string | null | undefined) => (v === undefined ? undefined : v?.trim() || null);
      const pincode = blankToNull(l.pincode);
      const mapUrl = blankToNull(l.mapUrl);
      const location = definedOnly({
        address: blankToNull(l.address),
        city: blankToNull(l.city),
        pincode: pincode ? normalizePincode(pincode) : pincode,
        mapUrl: mapUrl ? normalizeMapUrl(mapUrl) : mapUrl,
      });
      const [loc] = await tx.select({ id: locations.id }).from(locations).where(eq(locations.orgId, input.orgId)).limit(1);
      if (loc) {
        await tx
          .update(locations)
          .set({ ...location, updatedAt: now })
          .where(eq(locations.id, loc.id));
      }
    }
    if (input.preferences) {
      const merged = { ...(await getBookingPreferences(tx, input.orgId)), ...definedOnly(input.preferences) };
      validatePreferences(merged);
      await tx
        .insert(bookingPreferences)
        .values({ orgId: input.orgId, ...merged, updatedAt: now })
        .onConflictDoUpdate({ target: bookingPreferences.orgId, set: { ...merged, updatedAt: now } });
    }
    if (input.contacts) {
      if (input.contacts.length > 20) {
        throw new BookingError("invalid_input", "At most 20 contacts", { field: "contacts" });
      }
      const seen = new Set<string>();
      const rows = input.contacts.flatMap((c) => {
        const value = normalizeContact(c.kind, c.value);
        const key = `${c.kind}:${value.toLowerCase()}`;
        if (seen.has(key)) return [];
        seen.add(key);
        return [{ id: randomUUID(), orgId: input.orgId, kind: c.kind, value, label: c.label?.trim().slice(0, 60) || null }];
      });
      await tx.delete(shopContacts).where(eq(shopContacts.orgId, input.orgId));
      if (rows.length) await tx.insert(shopContacts).values(rows);
    }
    await audit(tx, input.orgId, input.actor, "update-shop", "shop", shop.id, {
      sections: Object.keys(input).filter((k) => !["orgId", "actor"].includes(k)),
    });
  });
  return getShopOverview(db, input.orgId);
}

/** Drop undefined fields so a patch only touches what the caller sent. */
function definedOnly<T extends object>(obj: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as {
    [K in keyof T]?: Exclude<T[K], undefined>;
  };
}

function validatePreferences(p: typeof DEFAULT_PREFERENCES) {
  const bad = (field: string, msg: string) => {
    throw new BookingError("invalid_input", msg, { field });
  };
  if (p.slotIntervalMin < 5 || p.slotIntervalMin > 240) bad("slotIntervalMin", "Slot interval must be 5–240 minutes");
  if (p.maxAdvanceDays < 1 || p.maxAdvanceDays > 365) bad("maxAdvanceDays", "Booking window must be 1–365 days");
  if (p.minNoticeMin < 0 || p.minNoticeMin > 10080) bad("minNoticeMin", "Minimum notice must be 0–10080 minutes");
  if (p.cancelCutoffMin < 0 || p.cancelCutoffMin > 10080) bad("cancelCutoffMin", "Cancellation cutoff must be 0–10080 minutes");
  if (p.holdMinutes < 1 || p.holdMinutes > 60) bad("holdMinutes", "Hold time must be 1–60 minutes");
  if (p.reminderOffsetsMin.some((m) => !Number.isInteger(m) || m < 15 || m > 10080) || p.reminderOffsetsMin.length > 3) {
    bad("reminderOffsetsMin", "Up to 3 reminders, each 15 minutes to 7 days before");
  }
}

// ---------------------------------------------------------------- services

export interface UpsertServiceInput {
  orgId: string;
  actor: Actor;
  id?: string | undefined;
  name?: string | undefined;
  description?: string | null | undefined;
  durationMin?: number | undefined;
  priceRupees?: number | null | undefined;
  bufferAfterMin?: number | undefined;
  active?: boolean | undefined;
  /** Staff/bays that offer this service. Omit to keep (update) or use all (create). */
  resourceIds?: string[] | undefined;
}

export async function upsertService(db: Db, input: UpsertServiceInput) {
  await requireShop(db, input.orgId);
  if (input.durationMin !== undefined && (input.durationMin < 5 || input.durationMin > 1440)) {
    throw new BookingError("invalid_input", "Duration must be 5–1440 minutes", { field: "durationMin" });
  }
  if (input.priceRupees != null && (input.priceRupees < 0 || input.priceRupees > 1_000_000)) {
    throw new BookingError("invalid_input", "Price must be between ₹0 and ₹10,00,000", { field: "priceRupees" });
  }
  const now = new Date();
  return db.transaction(async (tx) => {
    let id = input.id;
    const fields = definedOnly({
      name: input.name?.trim().slice(0, 80),
      description: input.description === undefined ? undefined : (input.description?.slice(0, 500) ?? null),
      durationMin: input.durationMin,
      pricePaise:
        input.priceRupees === undefined ? undefined : input.priceRupees === null ? null : Math.round(input.priceRupees * 100),
      bufferAfterMin: input.bufferAfterMin,
      active: input.active,
    });
    if (id) {
      const updated = await tx
        .update(services)
        .set({ ...fields, updatedAt: now })
        .where(and(eq(services.orgId, input.orgId), eq(services.id, id)))
        .returning({ id: services.id });
      if (!updated.length) throw new BookingError("not_found", "Service not found", { id });
    } else {
      if (!input.name?.trim() || input.durationMin === undefined) {
        throw new BookingError("invalid_input", "A new service needs a name and duration", { field: "name" });
      }
      id = randomUUID();
      await tx.insert(services).values({
        id,
        orgId: input.orgId,
        name: input.name.trim().slice(0, 80),
        durationMin: input.durationMin,
        ...fields,
      });
    }
    let resourceIds = input.resourceIds;
    if (!input.id && resourceIds === undefined) {
      resourceIds = (
        await tx.select({ id: resources.id }).from(resources).where(eq(resources.orgId, input.orgId))
      ).map((r) => r.id);
    }
    if (resourceIds !== undefined) await setLinks(tx, input.orgId, { serviceId: id }, resourceIds);
    await audit(tx, input.orgId, input.actor, input.id ? "update-service" : "create-service", "service", id);
    return { id };
  });
}

// ---------------------------------------------------------------- staff / bays

export interface UpsertResourceInput {
  orgId: string;
  actor: Actor;
  id?: string | undefined;
  name?: string | undefined;
  active?: boolean | undefined;
  /** Services this stylist/bay can do. Omit to keep (update) or use all (create). */
  serviceIds?: string[] | undefined;
}

export async function upsertResource(db: Db, input: UpsertResourceInput) {
  const shop = await requireShop(db, input.orgId);
  const now = new Date();
  return db.transaction(async (tx) => {
    let id = input.id;
    if (id) {
      const updated = await tx
        .update(resources)
        .set({
          ...definedOnly({ name: input.name?.trim().slice(0, 60), active: input.active }),
          updatedAt: now,
        })
        .where(and(eq(resources.orgId, input.orgId), eq(resources.id, id)))
        .returning({ id: resources.id });
      if (!updated.length) throw new BookingError("not_found", "Staff member or bay not found", { id });
    } else {
      if (!input.name?.trim()) throw new BookingError("invalid_input", "Name is required", { field: "name" });
      const [loc] = await tx.select({ id: locations.id }).from(locations).where(eq(locations.orgId, input.orgId)).limit(1);
      if (!loc) throw new BookingError("not_found", "Shop location not found");
      id = randomUUID();
      await tx.insert(resources).values({
        id,
        orgId: input.orgId,
        locationId: loc.id,
        kind: shop.vertical === "garage" ? "bay" : "staff",
        name: input.name.trim().slice(0, 60),
        active: input.active ?? true,
      });
    }
    let serviceIds = input.serviceIds;
    if (!input.id && serviceIds === undefined) {
      serviceIds = (
        await tx.select({ id: services.id }).from(services).where(eq(services.orgId, input.orgId))
      ).map((s) => s.id);
    }
    if (serviceIds !== undefined) await setLinks(tx, input.orgId, { resourceId: id }, serviceIds);
    await audit(tx, input.orgId, input.actor, input.id ? "update-resource" : "create-resource", "resource", id);
    return { id };
  });
}

/** Replace service↔resource links for one side, validating the other side belongs to the org. */
async function setLinks(
  tx: Tx,
  orgId: string,
  side: { serviceId: string } | { resourceId: string },
  otherIds: string[],
) {
  const unique = [...new Set(otherIds)];
  if ("serviceId" in side) {
    if (unique.length) {
      const found = await tx
        .select({ id: resources.id })
        .from(resources)
        .where(and(eq(resources.orgId, orgId), inArray(resources.id, unique)));
      if (found.length !== unique.length) throw new BookingError("not_found", "Unknown staff member or bay");
    }
    await tx
      .delete(resourceServices)
      .where(and(eq(resourceServices.orgId, orgId), eq(resourceServices.serviceId, side.serviceId)));
    if (unique.length) {
      await tx
        .insert(resourceServices)
        .values(unique.map((resourceId) => ({ orgId, resourceId, serviceId: side.serviceId })));
    }
  } else {
    if (unique.length) {
      const found = await tx
        .select({ id: services.id })
        .from(services)
        .where(and(eq(services.orgId, orgId), inArray(services.id, unique)));
      if (found.length !== unique.length) throw new BookingError("not_found", "Unknown service");
    }
    await tx
      .delete(resourceServices)
      .where(and(eq(resourceServices.orgId, orgId), eq(resourceServices.resourceId, side.resourceId)));
    if (unique.length) {
      await tx
        .insert(resourceServices)
        .values(unique.map((serviceId) => ({ orgId, resourceId: side.resourceId, serviceId })));
    }
  }
}

// ---------------------------------------------------------------- hours & closures

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$|^24:00$/;

export interface SetHoursInput {
  orgId: string;
  actor: Actor;
  /** Omit for shop opening hours; give a staff/bay id for their own hours. */
  resourceId?: string | null | undefined;
  /** Full replacement. Empty array for a resource = follow shop hours. */
  hours: Array<{ weekday: number; startTime: string; endTime: string }>;
}

export async function setWeeklyHours(db: Db, input: SetHoursInput) {
  await requireShop(db, input.orgId);
  for (const h of input.hours) {
    if (!Number.isInteger(h.weekday) || h.weekday < 0 || h.weekday > 6) {
      throw new BookingError("invalid_input", "Weekday must be 0 (Sunday) to 6 (Saturday)", { field: "weekday" });
    }
    if (!HHMM.test(h.startTime) || !HHMM.test(h.endTime) || h.endTime <= h.startTime) {
      throw new BookingError("invalid_input", `Invalid hours ${h.startTime}–${h.endTime}`, { field: "hours" });
    }
  }
  for (let d = 0; d <= 6; d++) {
    const day = input.hours.filter((h) => h.weekday === d).sort((a, b) => a.startTime.localeCompare(b.startTime));
    for (let i = 1; i < day.length; i++) {
      if (day[i]!.startTime < day[i - 1]!.endTime) {
        throw new BookingError("invalid_input", "Opening hours on the same day overlap", { weekday: d });
      }
    }
  }
  const resourceId = input.resourceId ?? null;
  return db.transaction(async (tx) => {
    const [loc] = await tx.select({ id: locations.id }).from(locations).where(eq(locations.orgId, input.orgId)).limit(1);
    if (!loc) throw new BookingError("not_found", "Shop location not found");
    if (resourceId) {
      const [r] = await tx
        .select({ id: resources.id })
        .from(resources)
        .where(and(eq(resources.orgId, input.orgId), eq(resources.id, resourceId)))
        .limit(1);
      if (!r) throw new BookingError("not_found", "Staff member or bay not found");
    }
    await tx
      .delete(availabilityRules)
      .where(
        and(
          eq(availabilityRules.orgId, input.orgId),
          eq(availabilityRules.locationId, loc.id),
          resourceId ? eq(availabilityRules.resourceId, resourceId) : isNull(availabilityRules.resourceId),
        ),
      );
    if (input.hours.length) {
      await tx.insert(availabilityRules).values(
        input.hours.map((h) => ({
          id: randomUUID(),
          orgId: input.orgId,
          locationId: loc.id,
          resourceId,
          weekday: h.weekday,
          startTime: h.startTime,
          endTime: h.endTime,
        })),
      );
    }
    await audit(tx, input.orgId, input.actor, "set-weekly-hours", resourceId ? "resource" : "location", resourceId ?? loc.id, {
      days: input.hours.length,
    });
    return { locationId: loc.id, resourceId, count: input.hours.length };
  });
}

export async function addClosure(
  db: Db,
  input: {
    orgId: string;
    actor: Actor;
    startsAt: Date;
    endsAt: Date;
    resourceId?: string | null | undefined;
    reason?: string | undefined;
  },
) {
  await requireShop(db, input.orgId);
  if (!(input.endsAt > input.startsAt)) {
    throw new BookingError("invalid_input", "End must be after start", { field: "endsAt" });
  }
  if (input.endsAt.getTime() - input.startsAt.getTime() > 90 * 24 * 3600_000) {
    throw new BookingError("invalid_input", "A closure can be at most 90 days", { field: "endsAt" });
  }
  const [loc] = await db.select({ id: locations.id }).from(locations).where(eq(locations.orgId, input.orgId)).limit(1);
  if (!loc) throw new BookingError("not_found", "Shop location not found");
  if (input.resourceId) {
    const [r] = await db
      .select({ id: resources.id })
      .from(resources)
      .where(and(eq(resources.orgId, input.orgId), eq(resources.id, input.resourceId)))
      .limit(1);
    if (!r) throw new BookingError("not_found", "Staff member or bay not found");
  }
  const id = randomUUID();
  await db.insert(availabilityExceptions).values({
    id,
    orgId: input.orgId,
    locationId: loc.id,
    resourceId: input.resourceId ?? null,
    startsAt: input.startsAt,
    endsAt: input.endsAt,
    reason: input.reason?.slice(0, 200) ?? null,
  });
  await audit(db, input.orgId, input.actor, "add-closure", "closure", id, { resourceId: input.resourceId ?? null });
  return { id };
}

export async function removeClosure(db: Db, input: { orgId: string; actor: Actor; id: string }) {
  const removed = await db
    .delete(availabilityExceptions)
    .where(and(eq(availabilityExceptions.orgId, input.orgId), eq(availabilityExceptions.id, input.id)))
    .returning({ id: availabilityExceptions.id });
  if (!removed.length) throw new BookingError("not_found", "Closure not found", { id: input.id });
  await audit(db, input.orgId, input.actor, "remove-closure", "closure", input.id);
  return { id: input.id };
}

// ---------------------------------------------------------------- helpers

export async function requireShop(db: Executor, orgId: string) {
  const shop = await getShopForOrg(db, orgId);
  if (!shop) throw new BookingError("not_found", "Set up your shop first", { setupRequired: true });
  return shop;
}

async function audit(
  db: Executor,
  orgId: string,
  actor: Actor,
  action: string,
  entity: string,
  entityId: string | null,
  details?: Record<string, unknown>,
) {
  await db.insert(auditLog).values({
    id: randomUUID(),
    orgId,
    actorType: actor.type,
    actorRef: actor.ref ?? null,
    action,
    entity,
    entityId,
    details: details ?? null,
  });
}
