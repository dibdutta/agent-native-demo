/**
 * Customer self-service without accounts: a private "my bookings" link.
 *
 * - Each booking issues a random 256-bit token for that customer at that shop.
 *   Only its SHA-256 is stored, so a database leak doesn't leak working links.
 * - A token resolves to exactly one (shop, customer). Everything a customer can
 *   see or change is filtered by that customer id and that shop's org id.
 * - Tokens expire (180 days) and can be revoked. A phone number alone never
 *   grants access: typed numbers aren't verified on the web.
 * Later: send the link by WhatsApp/email, and add OTP as a second way in.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";

import { and, asc, desc, eq, gt, gte, isNull } from "drizzle-orm";

import * as schema from "../db/schema.js";
import { type Actor, type Db, cancelBooking, getBookingPreferences } from "./booking.js";
import { BookingError } from "./errors.js";
import { dateLabel, timeLabel } from "./labels.js";

const TOKEN_TTL_DAYS = 180;
const PAST_DAYS_SHOWN = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export interface CustomerIdentity {
  orgId: string;
  customerId: string;
  name: string | null;
  phoneE164: string;
}

/** Create a new private link token for a customer of one shop. Returns the secret once. */
export async function issueCustomerToken(db: Db, orgId: string, customerId: string, now = new Date()) {
  const token = randomBytes(32).toString("base64url");
  await db.insert(schema.customerAccess).values({
    id: randomUUID(),
    orgId,
    customerId,
    tokenHash: hash(token),
    expiresAt: new Date(now.getTime() + TOKEN_TTL_DAYS * DAY_MS),
  });
  return token;
}

/** The customer a token belongs to at this shop, or null (unknown, other shop, expired, revoked). */
export async function resolveCustomerToken(
  db: Db,
  orgId: string,
  token: string | null | undefined,
  now = new Date(),
): Promise<CustomerIdentity | null> {
  if (!token || !/^[A-Za-z0-9_-]{40,64}$/.test(token)) return null;
  const [row] = await db
    .select({
      accessId: schema.customerAccess.id,
      customerId: schema.customers.id,
      name: schema.customers.name,
      phoneE164: schema.customers.phoneE164,
    })
    .from(schema.customerAccess)
    .innerJoin(schema.customers, eq(schema.customers.id, schema.customerAccess.customerId))
    .where(
      and(
        eq(schema.customerAccess.tokenHash, hash(token)),
        eq(schema.customerAccess.orgId, orgId),
        eq(schema.customers.orgId, orgId),
        isNull(schema.customerAccess.revokedAt),
        gt(schema.customerAccess.expiresAt, now),
      ),
    )
    .limit(1);
  if (!row) return null;
  await db
    .update(schema.customerAccess)
    .set({ lastUsedAt: now })
    .where(eq(schema.customerAccess.id, row.accessId));
  return { orgId, customerId: row.customerId, name: row.name, phoneE164: row.phoneE164 };
}

/** Customer id for a phone number at a shop (after a booking created it). */
export async function customerIdForPhone(db: Db, orgId: string, phoneE164: string) {
  const [row] = await db
    .select({ id: schema.customers.id })
    .from(schema.customers)
    .where(and(eq(schema.customers.orgId, orgId), eq(schema.customers.phoneE164, phoneE164)))
    .limit(1);
  return row?.id ?? null;
}

/** This customer's bookings at this shop: upcoming first, then the last 30 days. */
export async function listMyBookings(db: Db, who: CustomerIdentity, now = new Date()) {
  const [loc] = await db
    .select({ timezone: schema.locations.timezone })
    .from(schema.locations)
    .where(eq(schema.locations.orgId, who.orgId))
    .orderBy(asc(schema.locations.createdAt))
    .limit(1);
  const tz = loc?.timezone ?? "Asia/Kolkata";
  const prefs = await getBookingPreferences(db, who.orgId);
  const rows = await db
    .select({
      id: schema.appointments.id,
      status: schema.appointments.status,
      startsAt: schema.appointments.startsAt,
      service: schema.services.name,
      with: schema.resources.name,
      regNumber: schema.vehicles.regNumber,
    })
    .from(schema.appointments)
    .innerJoin(schema.services, eq(schema.services.id, schema.appointments.serviceId))
    .innerJoin(schema.resources, eq(schema.resources.id, schema.appointments.resourceId))
    .leftJoin(schema.vehicles, eq(schema.vehicles.id, schema.appointments.vehicleId))
    .where(
      and(
        eq(schema.appointments.orgId, who.orgId),
        eq(schema.appointments.customerId, who.customerId),
        gte(schema.appointments.startsAt, new Date(now.getTime() - PAST_DAYS_SHOWN * DAY_MS)),
      ),
    )
    .orderBy(desc(schema.appointments.startsAt))
    .limit(50);

  const visible = rows.filter((r) => r.status !== "held" && r.status !== "expired");
  const toView = (r: (typeof rows)[number]) => {
    const active = r.status === "pending" || r.status === "confirmed";
    const beforeCutoff = r.startsAt.getTime() - now.getTime() >= prefs.cancelCutoffMin * 60_000;
    return {
      id: r.id,
      reference: r.id.replace(/-/g, "").slice(0, 8).toUpperCase(),
      status: r.status,
      service: r.service,
      with: r.with,
      vehicle: r.regNumber,
      when: `${dateLabel(r.startsAt, tz)}, ${timeLabel(r.startsAt, tz)}`,
      startsAt: r.startsAt.toISOString(),
      canCancel: active && r.startsAt > now && beforeCutoff,
    };
  };
  const upcoming = visible
    .filter((r) => r.startsAt >= now && (r.status === "pending" || r.status === "confirmed"))
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
    .map(toView);
  const upcomingIds = new Set(upcoming.map((u) => u.id));
  const past = visible.filter((r) => !upcomingIds.has(r.id)).map(toView);
  return {
    customer: { name: who.name, phone: maskPhone(who.phoneE164) },
    cancelCutoffHours: prefs.cancelCutoffMin / 60,
    upcoming,
    past,
  };
}

/** Cancel one of this customer's own bookings (shop's cancellation cutoff applies). */
export async function cancelMyBooking(db: Db, who: CustomerIdentity, appointmentId: string, now = new Date()) {
  const [own] = await db
    .select({ id: schema.appointments.id })
    .from(schema.appointments)
    .where(
      and(
        eq(schema.appointments.orgId, who.orgId),
        eq(schema.appointments.id, appointmentId),
        eq(schema.appointments.customerId, who.customerId),
      ),
    )
    .limit(1);
  // Same answer for "not yours" and "doesn't exist".
  if (!own) throw new BookingError("not_found", "Booking not found.");
  const actor: Actor = { type: "customer", ref: who.phoneE164 };
  return cancelBooking(db, { orgId: who.orgId, appointmentId, actor, enforceCutoff: true, now });
}

/** Revoke every link for a customer (e.g. "lost my phone"). */
export async function revokeCustomerTokens(db: Db, orgId: string, customerId: string, now = new Date()) {
  await db
    .update(schema.customerAccess)
    .set({ revokedAt: now })
    .where(
      and(
        eq(schema.customerAccess.orgId, orgId),
        eq(schema.customerAccess.customerId, customerId),
        isNull(schema.customerAccess.revokedAt),
      ),
    );
}

/** +919820011223 → +91 98•••••223 */
export function maskPhone(e164: string) {
  const local = e164.replace(/^\+91/, "");
  if (local.length < 6) return e164;
  return `${e164.startsWith("+91") ? "+91 " : ""}${local.slice(0, 2)}${"•".repeat(local.length - 5)}${local.slice(-3)}`;
}
