/**
 * What anonymous visitors may see and do for one shop (public page /b/<slug>,
 * web chat, WhatsApp). Everything here is read-only except bookPublic().
 *
 * Never returns: settings (booking rules other than what a customer needs),
 * other customers, appointments, audit data, org/user ids.
 */
import { and, asc, eq, inArray } from "drizzle-orm";

import * as schema from "../db/schema.js";
import {
  type Actor,
  type Db,
  createBooking,
  getAvailableSlots,
  getBookingPreferences,
  listCustomerUpcoming,
} from "./booking.js";
import { BookingError } from "./errors.js";
import { normalizePhone } from "./normalize.js";
import { issueCustomerToken } from "./customer-access.js";
import { dateLabel, dayLabel, timeLabel } from "./labels.js";
import { addDays, zonedDate } from "./time.js";

/** Upcoming bookings one unverified (web) phone number may hold per shop. */
export const WEB_BOOKING_LIMIT = 3;
const MAX_PUBLIC_SLOTS = 48;

export async function findPublicShop(db: Db, slug: string) {
  if (!/^[a-z0-9-]{1,80}$/.test(slug)) return null;
  const [shop] = await db.select().from(schema.shops).where(eq(schema.shops.slug, slug)).limit(1);
  return shop ?? null;
}

async function primaryLocation(db: Db, orgId: string) {
  const [loc] = await db
    .select()
    .from(schema.locations)
    .where(and(eq(schema.locations.orgId, orgId), eq(schema.locations.active, true)))
    .orderBy(asc(schema.locations.createdAt))
    .limit(1);
  if (!loc) throw new BookingError("not_found", "This shop isn't taking bookings right now.");
  return loc;
}

export { dateLabel, dayLabel, timeLabel };

/** The customer-facing profile of a shop. */
export async function getPublicShopView(db: Db, orgId: string, now = new Date()) {
  const [shop] = await db.select().from(schema.shops).where(eq(schema.shops.orgId, orgId)).limit(1);
  if (!shop) throw new BookingError("not_found", "Shop not found.");
  const loc = await primaryLocation(db, orgId);
  const [contacts, svc, res, links, rules, prefs] = await Promise.all([
    db
      .select({ kind: schema.shopContacts.kind, value: schema.shopContacts.value, label: schema.shopContacts.label })
      .from(schema.shopContacts)
      .where(and(eq(schema.shopContacts.orgId, orgId), eq(schema.shopContacts.isPublic, true)))
      .limit(20),
    db
      .select()
      .from(schema.services)
      .where(and(eq(schema.services.orgId, orgId), eq(schema.services.active, true)))
      .orderBy(asc(schema.services.name))
      .limit(50),
    db
      .select({ id: schema.resources.id, name: schema.resources.name })
      .from(schema.resources)
      .where(
        and(
          eq(schema.resources.orgId, orgId),
          eq(schema.resources.locationId, loc.id),
          eq(schema.resources.active, true),
        ),
      )
      .orderBy(asc(schema.resources.name))
      .limit(30),
    db
      .select({ resourceId: schema.resourceServices.resourceId, serviceId: schema.resourceServices.serviceId })
      .from(schema.resourceServices)
      .where(eq(schema.resourceServices.orgId, orgId)),
    db
      .select()
      .from(schema.availabilityRules)
      .where(and(eq(schema.availabilityRules.orgId, orgId), eq(schema.availabilityRules.locationId, loc.id))),
    getBookingPreferences(db, orgId),
  ]);
  const activeResourceIds = new Set(res.map((r) => r.id));
  const shopHours = rules.filter((r) => r.resourceId === null);
  const today = zonedDate(now, loc.timezone);
  return {
    name: shop.name,
    slug: shop.slug,
    shopCode: shop.shopCode,
    vertical: shop.vertical,
    description: shop.description,
    brandColor: shop.brandColor,
    address: loc.address,
    city: loc.city,
    pincode: loc.pincode,
    mapUrl: loc.mapUrl,
    timeZone: loc.timezone,
    contacts,
    /** weekday 0 = Sunday; empty spans = closed */
    hours: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
      weekday,
      spans: shopHours
        .filter((r) => r.weekday === weekday)
        .sort((a, b) => a.startTime.localeCompare(b.startTime))
        .map((r) => ({ start: r.startTime, end: r.endTime })),
    })),
    services: svc.map((s) => ({
      id: s.id,
      name: s.name,
      description: s.description,
      durationMin: s.durationMin,
      priceRupees: s.pricePaise === null ? null : s.pricePaise / 100,
      resourceIds: links
        .filter((l) => l.serviceId === s.id && activeResourceIds.has(l.resourceId))
        .map((l) => l.resourceId),
    })),
    resources: res,
    booking: {
      /** False when no active stylist/bay offers any service: nothing can be booked online. */
      online: svc.some((s) => links.some((l) => l.serviceId === s.id && activeResourceIds.has(l.resourceId))),
      today,
      lastDate: addDays(today, prefs.maxAdvanceDays),
      autoConfirm: prefs.autoConfirm,
      needsVehicle: shop.vertical === "garage",
    },
  };
}

export type PublicShopView = Awaited<ReturnType<typeof getPublicShopView>>;

/** Free start times for one local date, within the shop's booking window. */
export async function findPublicSlots(
  db: Db,
  orgId: string,
  args: { serviceId: string; date: string; resourceId?: string | undefined; after?: string | undefined },
  now = new Date(),
) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(args.date)) throw new BookingError("invalid_input", "Pick a valid date.");
  const loc = await primaryLocation(db, orgId);
  if (args.resourceId) {
    const [res] = await db
      .select({ id: schema.resources.id })
      .from(schema.resources)
      .where(
        and(
          eq(schema.resources.orgId, orgId),
          eq(schema.resources.id, args.resourceId),
          eq(schema.resources.active, true),
        ),
      )
      .limit(1);
    if (!res) {
      throw new BookingError("invalid_input", "Unknown stylist/bay. Leave it out to search everyone.", {
        field: "resourceId",
      });
    }
  }
  const prefs = await getBookingPreferences(db, orgId);
  const today = zonedDate(now, loc.timezone);
  const lastDate = addDays(today, prefs.maxAdvanceDays);
  if (args.date < today || args.date > lastDate) {
    return {
      date: args.date,
      slots: [],
      reason: "outside_booking_window" as SlotsEmptyReason,
      note: `Bookings are open from ${dayLabel(today)} to ${dayLabel(lastDate)}.`,
    };
  }
  const [found] = await getAvailableSlots(db, {
    orgId,
    serviceId: args.serviceId,
    fromDate: args.date,
    toDate: args.date,
    locationId: loc.id,
    resourceId: args.resourceId,
    now,
  });
  const slots = (found?.slots ?? [])
    .filter((s) => {
      if (!args.after) return true;
      const hhmm = s.startsAt.toLocaleTimeString("en-GB", { timeZone: loc.timezone, hour: "2-digit", minute: "2-digit" });
      return hhmm >= args.after;
    })
    .slice(0, MAX_PUBLIC_SLOTS)
    .map((s) => ({ startsAt: s.startsAt.toISOString(), label: timeLabel(s.startsAt, loc.timezone) }));
  if (slots.length) return { date: args.date, slots };
  return { date: args.date, slots, ...(await whyNoSlots(db, orgId, loc.id, args)) };
}

export type SlotsEmptyReason = "not_bookable_online" | "closed" | "outside_booking_window" | "fully_booked";

/**
 * Explain an empty slot list so customers (and the chat model) don't keep
 * trying other dates when the real problem is the shop's setup.
 */
async function whyNoSlots(
  db: Db,
  orgId: string,
  locationId: string,
  args: { serviceId: string; date: string; resourceId?: string | undefined },
): Promise<{ reason: SlotsEmptyReason; note: string }> {
  const offeredBy = await db
    .select({ id: schema.resources.id })
    .from(schema.resourceServices)
    .innerJoin(schema.resources, eq(schema.resources.id, schema.resourceServices.resourceId))
    .where(
      and(
        eq(schema.resourceServices.orgId, orgId),
        eq(schema.resourceServices.serviceId, args.serviceId),
        eq(schema.resources.locationId, locationId),
        eq(schema.resources.active, true),
        ...(args.resourceId ? [eq(schema.resources.id, args.resourceId)] : []),
      ),
    )
    .limit(1);
  if (!offeredBy.length) {
    return {
      reason: "not_bookable_online",
      note: args.resourceId
        ? "That stylist/bay doesn't offer this service. Choose anyone."
        : "This service can't be booked online right now. Please call or WhatsApp the shop.",
    };
  }
  const weekday = new Date(`${args.date}T12:00:00Z`).getUTCDay();
  const open = await db
    .select({ id: schema.availabilityRules.id })
    .from(schema.availabilityRules)
    .where(
      and(
        eq(schema.availabilityRules.orgId, orgId),
        eq(schema.availabilityRules.locationId, locationId),
        eq(schema.availabilityRules.weekday, weekday),
      ),
    )
    .limit(1);
  if (!open.length) return { reason: "closed", note: `The shop is closed on ${dayLabel(args.date)}.` };
  return { reason: "fully_booked", note: `No free times on ${dayLabel(args.date)}. Try another day.` };
}

/** Unverified phone numbers can't pile up bookings at one shop. */
export async function assertWebBookingLimit(db: Db, orgId: string, phone: string, now = new Date()) {
  const upcoming = await listCustomerUpcoming(db, { orgId, phone, now, limit: WEB_BOOKING_LIMIT + 1 });
  if (upcoming.length >= WEB_BOOKING_LIMIT) {
    throw new BookingError(
      "invalid_input",
      `This number already has ${WEB_BOOKING_LIMIT} upcoming bookings here. Please contact the shop to change them.`,
      { field: "phone" },
    );
  }
}

export interface PublicBookingInput {
  serviceId: string;
  startsAt: string;
  resourceId?: string | undefined;
  name: string;
  phone: string;
  vehicle?: { regNumber: string; make?: string | undefined; model?: string | undefined } | undefined;
  notes?: string | undefined;
}

/** Book from the public page. Same engine and checks as every other channel. */
export async function bookPublic(db: Db, orgId: string, input: PublicBookingInput, now = new Date()) {
  const name = input.name.trim();
  if (name.length < 2 || name.length > 80) {
    throw new BookingError("invalid_input", "Enter your name (2–80 characters).", { field: "name" });
  }
  const startsAt = new Date(input.startsAt);
  if (Number.isNaN(startsAt.getTime())) throw new BookingError("invalid_input", "Pick a time from the list.");
  const phone = normalizePhone(input.phone);
  await assertWebBookingLimit(db, orgId, phone, now);
  const loc = await primaryLocation(db, orgId);
  const actor: Actor = { type: "customer", ref: phone };
  const appt = await createBooking(db, {
    orgId,
    serviceId: input.serviceId,
    startsAt,
    locationId: loc.id,
    resourceId: input.resourceId,
    customer: { phone, name },
    vehicle: input.vehicle,
    notes: input.notes?.trim().slice(0, 300) || undefined,
    source: "web",
    actor,
    now,
  });
  const booking = await describeBooking(db, orgId, appt.id, loc.timezone);
  // Private "my bookings" link for this customer (see customer-access.ts).
  const accessToken = await issueCustomerToken(db, orgId, appt.customerId, now);
  return { booking, accessToken };
}

/** Customer-safe summary of one booking (no ids of other entities). */
export async function describeBooking(db: Db, orgId: string, appointmentId: string, timeZone: string) {
  const [row] = await db
    .select({
      id: schema.appointments.id,
      status: schema.appointments.status,
      startsAt: schema.appointments.startsAt,
      service: schema.services.name,
      with: schema.resources.name,
    })
    .from(schema.appointments)
    .innerJoin(schema.services, eq(schema.services.id, schema.appointments.serviceId))
    .innerJoin(schema.resources, eq(schema.resources.id, schema.appointments.resourceId))
    .where(and(eq(schema.appointments.orgId, orgId), inArray(schema.appointments.id, [appointmentId])))
    .limit(1);
  if (!row) throw new BookingError("not_found", "Booking not found.");
  return {
    reference: row.id.replace(/-/g, "").slice(0, 8).toUpperCase(),
    status: row.status,
    service: row.service,
    with: row.with,
    when: `${dateLabel(row.startsAt, timeZone)}, ${timeLabel(row.startsAt, timeZone)}`,
    startsAt: row.startsAt.toISOString(),
  };
}
