/**
 * Booking operations. Framework-independent: every function takes a Drizzle
 * Postgres `db` and an explicit `orgId` resolved by the caller (session org
 * for owner actions; shop slug/code for public & WhatsApp paths).
 *
 * Double-booking protection follows the parent-lock protocol: inside one
 * transaction, lock the resource row FOR UPDATE, re-check overlaps, insert.
 * Every writer of appointments for a resource MUST go through this module.
 */
import { randomBytes, randomUUID } from "node:crypto";

import { and, asc, eq, gt, gte, inArray, lt, ne, or } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import * as schema from "../db/schema.js";
import {
  BLOCKING_STATUSES,
  type AppointmentEvent,
  appointmentMachine,
} from "./appointment-machine.js";
import {
  type Interval,
  type ResourceAvailabilityInput,
  type Slot,
  type WeeklyRule,
  blockFor,
  computeSlots,
  overlaps,
} from "./availability.js";
import { BookingError } from "./errors.js";
import { normalizePhone, normalizeRegNumber } from "./normalize.js";
import { MINUTE, addDays, assertTimeZone, zonedDate, zonedTimeToUtc } from "./time.js";

const {
  appointments,
  auditLog,
  availabilityExceptions,
  availabilityRules,
  bookingPreferences,
  customers,
  locations,
  resourceServices,
  resources,
  services,
  shops,
  vehicles,
} = schema;

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Executor = Db | Tx;

export type Actor =
  | { type: "user"; ref: string }
  | { type: "agent"; ref: string }
  | { type: "customer"; ref: string }
  | { type: "system"; ref?: string };

export const DEFAULT_PREFERENCES = {
  autoConfirm: true,
  minNoticeMin: 60,
  maxAdvanceDays: 30,
  slotIntervalMin: 30,
  cancelCutoffMin: 120,
  holdMinutes: 5,
  reminderOffsetsMin: [1440],
  channels: ["whatsapp", "email"] as Array<"email" | "whatsapp">,
};
export type BookingPrefs = typeof DEFAULT_PREFERENCES;

// ---------------------------------------------------------------- tenants

/** Resolve a shop for a public booking page. Returns null when unknown. */
export async function findShopBySlug(db: Executor, slug: string) {
  const [shop] = await db.select().from(shops).where(eq(shops.slug, slug.toLowerCase())).limit(1);
  return shop ?? null;
}

/** Resolve a shop from a WhatsApp shop code ("BOOK-GLAM42" → "GLAM42"). */
export async function findShopByCode(db: Executor, code: string) {
  const normalized = code.trim().toUpperCase();
  const [shop] = await db.select().from(shops).where(eq(shops.shopCode, normalized)).limit(1);
  return shop ?? null;
}

export async function getBookingPreferences(db: Executor, orgId: string): Promise<BookingPrefs> {
  const [row] = await db
    .select()
    .from(bookingPreferences)
    .where(eq(bookingPreferences.orgId, orgId))
    .limit(1);
  if (!row) return { ...DEFAULT_PREFERENCES };
  return {
    autoConfirm: row.autoConfirm,
    minNoticeMin: row.minNoticeMin,
    maxAdvanceDays: row.maxAdvanceDays,
    slotIntervalMin: row.slotIntervalMin,
    cancelCutoffMin: row.cancelCutoffMin,
    holdMinutes: row.holdMinutes,
    reminderOffsetsMin: row.reminderOffsetsMin,
    channels: row.channels,
  };
}

// ---------------------------------------------------------------- availability

/** SQL predicate: appointment currently blocks its resource. */
function blockingPredicate(now: Date) {
  return or(
    inArray(appointments.status, [...BLOCKING_STATUSES]),
    and(eq(appointments.status, "held"), gt(appointments.holdExpiresAt, now)),
  );
}

async function loadService(db: Executor, orgId: string, serviceId: string) {
  const [service] = await db
    .select()
    .from(services)
    .where(and(eq(services.orgId, orgId), eq(services.id, serviceId), eq(services.active, true)))
    .limit(1);
  if (!service) throw new BookingError("not_found", "Service not found", { serviceId });
  return service;
}

export interface AvailabilityRequest {
  orgId: string;
  serviceId: string;
  /** Local dates in the location's time zone, inclusive. Max 62 days. */
  fromDate: string;
  toDate: string;
  locationId?: string | undefined;
  resourceId?: string | undefined;
  now?: Date | undefined;
  /** Ignore this appointment's own time (when rescheduling it). */
  excludeAppointmentId?: string | undefined;
}

export interface LocationSlots {
  locationId: string;
  locationName: string;
  timeZone: string;
  slots: Slot[];
}

export async function getAvailableSlots(
  db: Executor,
  req: AvailabilityRequest,
): Promise<LocationSlots[]> {
  const now = req.now ?? new Date();
  const service = await loadService(db, req.orgId, req.serviceId);
  const prefs = await getBookingPreferences(db, req.orgId);

  const candidateRows = await db
    .select({
      id: resources.id,
      locationId: resources.locationId,
      locationName: locations.name,
      timeZone: locations.timezone,
    })
    .from(resources)
    .innerJoin(
      resourceServices,
      and(
        eq(resourceServices.resourceId, resources.id),
        eq(resourceServices.serviceId, service.id),
        eq(resourceServices.orgId, req.orgId),
      ),
    )
    .innerJoin(
      locations,
      and(eq(locations.id, resources.locationId), eq(locations.orgId, req.orgId)),
    )
    .where(
      and(
        eq(resources.orgId, req.orgId),
        eq(resources.active, true),
        eq(locations.active, true),
        req.locationId ? eq(resources.locationId, req.locationId) : undefined,
        req.resourceId ? eq(resources.id, req.resourceId) : undefined,
      ),
    );

  if (candidateRows.length === 0) return [];

  const byLocation = new Map<string, typeof candidateRows>();
  for (const row of candidateRows) {
    const list = byLocation.get(row.locationId) ?? [];
    list.push(row);
    byLocation.set(row.locationId, list);
  }

  const result: LocationSlots[] = [];
  for (const [locationId, rows] of byLocation) {
    const [first] = rows;
    if (!first) continue;
    const { timeZone, locationName } = first;
    assertTimeZone(timeZone);
    // Pad the busy-interval window by a day on each side for buffers/time zones.
    const rangeStart = zonedTimeToUtc(addDays(req.fromDate, -1), "00:00", timeZone);
    const rangeEnd = zonedTimeToUtc(addDays(req.toDate, 2), "00:00", timeZone);
    const inputs = await loadResourceInputs(
      db,
      req.orgId,
      locationId,
      rows.map((r) => r.id),
      { start: rangeStart, end: rangeEnd },
      now,
      req.excludeAppointmentId,
    );
    const slots = computeSlots(
      {
        timeZone,
        fromDate: req.fromDate,
        toDate: req.toDate,
        durationMin: service.durationMin,
        bufferBeforeMin: service.bufferBeforeMin,
        bufferAfterMin: service.bufferAfterMin,
        slotIntervalMin: prefs.slotIntervalMin,
        minNoticeMin: prefs.minNoticeMin,
        maxAdvanceDays: prefs.maxAdvanceDays,
        now,
      },
      inputs,
    );
    result.push({ locationId, locationName, timeZone, slots });
  }
  return result;
}

async function loadResourceInputs(
  db: Executor,
  orgId: string,
  locationId: string,
  resourceIds: string[],
  range: Interval,
  now: Date,
  excludeAppointmentId?: string,
): Promise<ResourceAvailabilityInput[]> {
  const [rules, closures, booked] = await Promise.all([
    db
      .select()
      .from(availabilityRules)
      .where(and(eq(availabilityRules.orgId, orgId), eq(availabilityRules.locationId, locationId))),
    db
      .select()
      .from(availabilityExceptions)
      .where(
        and(
          eq(availabilityExceptions.orgId, orgId),
          eq(availabilityExceptions.locationId, locationId),
          lt(availabilityExceptions.startsAt, range.end),
          gt(availabilityExceptions.endsAt, range.start),
        ),
      ),
    db
      .select({
        resourceId: appointments.resourceId,
        start: appointments.blockStartsAt,
        end: appointments.blockEndsAt,
      })
      .from(appointments)
      .where(
        and(
          eq(appointments.orgId, orgId),
          inArray(appointments.resourceId, resourceIds),
          lt(appointments.blockStartsAt, range.end),
          gt(appointments.blockEndsAt, range.start),
          blockingPredicate(now),
          excludeAppointmentId ? ne(appointments.id, excludeAppointmentId) : undefined,
        ),
      ),
  ]);

  const locationRules: WeeklyRule[] = rules.filter((r) => r.resourceId === null);
  return resourceIds.map((id) => {
    const own = rules.filter((r) => r.resourceId === id);
    return {
      id,
      rules: own.length > 0 ? own : locationRules,
      busy: [
        ...closures
          .filter((c) => c.resourceId === null || c.resourceId === id)
          .map((c) => ({ start: c.startsAt, end: c.endsAt })),
        ...booked.filter((b) => b.resourceId === id).map((b) => ({ start: b.start, end: b.end })),
      ],
    };
  });
}

// ---------------------------------------------------------------- create

export interface CreateBookingInput {
  orgId: string;
  serviceId: string;
  startsAt: Date;
  locationId?: string | undefined;
  /** Preferred stylist / bay. Omit to let the system pick any free one. */
  resourceId?: string | undefined;
  customer: {
    phone: string;
    name?: string | undefined;
    email?: string | undefined;
    whatsappOptIn?: boolean | undefined;
  };
  vehicle?:
    | {
        regNumber: string;
        make?: string | undefined;
        model?: string | undefined;
        year?: number | undefined;
        fuelType?: (typeof schema.FUEL_TYPES)[number] | undefined;
      }
    | undefined;
  source: schema.BookingSource;
  notes?: string | undefined;
  /** Create a short hold (customer still confirming, e.g. on WhatsApp). */
  hold?: boolean | undefined;
  actor: Actor;
  now?: Date | undefined;
}

export async function createBooking(db: Db, input: CreateBookingInput) {
  const now = input.now ?? new Date();
  const phoneE164 = normalizePhone(input.customer.phone);
  const regNumber = input.vehicle ? normalizeRegNumber(input.vehicle.regNumber) : undefined;
  if (input.notes && input.notes.length > 1000) {
    throw new BookingError("invalid_input", "Notes are too long", { field: "notes" });
  }

  const [shop] = await db.select().from(shops).where(eq(shops.orgId, input.orgId)).limit(1);
  if (!shop) throw new BookingError("not_found", "Shop not found");
  if (shop.vertical === "garage" && !regNumber) {
    throw new BookingError("invalid_input", "Vehicle registration number is required", {
      field: "regNumber",
    });
  }

  const service = await loadService(db, input.orgId, input.serviceId);
  const prefs = await getBookingPreferences(db, input.orgId);

  // 1. The requested start must be an offered slot (hours, notice, closures).
  const offered = await findOfferedSlot(db, input, now);
  const { startsAt, endsAt, block } = blockFor(
    input.startsAt,
    service.durationMin,
    service.bufferBeforeMin,
    service.bufferAfterMin,
  );

  const status = input.hold ? "held" : prefs.autoConfirm ? "confirmed" : "pending";

  // 2. Serialize per resource and re-check inside the transaction.
  return db.transaction(async (tx) => {
    const customer = await upsertCustomer(tx, input.orgId, phoneE164, input.customer, now);
    const vehicleId = regNumber
      ? await upsertVehicle(tx, input.orgId, customer.id, regNumber, input.vehicle!)
      : null;

    for (const resourceId of offered.resourceIds) {
      const [locked] = await tx
        .select({ id: resources.id })
        .from(resources)
        .where(and(eq(resources.orgId, input.orgId), eq(resources.id, resourceId)))
        .for("update");
      if (!locked) continue;

      // Expire stale holds that would otherwise sit in the way.
      await tx
        .update(appointments)
        .set({ status: "expired", updatedAt: now })
        .where(
          and(
            eq(appointments.resourceId, resourceId),
            inArray(appointments.status, [...appointmentMachine.fromStates("expire")]),
            lt(appointments.holdExpiresAt, now),
          ),
        );

      const conflicts = await tx
        .select({ id: appointments.id, start: appointments.blockStartsAt, end: appointments.blockEndsAt })
        .from(appointments)
        .where(
          and(
            eq(appointments.resourceId, resourceId),
            lt(appointments.blockStartsAt, block.end),
            gt(appointments.blockEndsAt, block.start),
            blockingPredicate(now),
          ),
        );
      if (conflicts.some((c) => overlaps(block, { start: c.start, end: c.end }))) continue;

      const id = randomUUID();
      const [created] = await tx
        .insert(appointments)
        .values({
          id,
          orgId: input.orgId,
          locationId: offered.locationId,
          resourceId,
          serviceId: service.id,
          customerId: customer.id,
          vehicleId,
          startsAt,
          endsAt,
          blockStartsAt: block.start,
          blockEndsAt: block.end,
          status,
          holdExpiresAt: input.hold ? new Date(now.getTime() + prefs.holdMinutes * MINUTE) : null,
          source: input.source,
          notes: input.notes ?? null,
          publicToken: randomBytes(24).toString("base64url"),
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      if (!created) throw new Error("Appointment insert returned no row");

      await audit(tx, input.orgId, input.actor, "create-booking", "appointment", id, {
        status,
        source: input.source,
        startsAt: startsAt.toISOString(),
        resourceId,
      });
      return created;
    }

    throw new BookingError("slot_unavailable", "That time was just taken. Please pick another slot.", {
      startsAt: input.startsAt.toISOString(),
    });
  });
}

interface SlotLookup {
  orgId: string;
  serviceId: string;
  startsAt: Date;
  locationId?: string | undefined;
  resourceId?: string | undefined;
  excludeAppointmentId?: string | undefined;
}

async function findOfferedSlot(db: Db, input: SlotLookup, now: Date) {
  // Look at the local day of the requested start in each candidate location.
  const locs = await db
    .select({ id: locations.id, timezone: locations.timezone })
    .from(locations)
    .where(
      and(
        eq(locations.orgId, input.orgId),
        eq(locations.active, true),
        input.locationId ? eq(locations.id, input.locationId) : undefined,
      ),
    );
  for (const loc of locs) {
    const day = zonedDate(input.startsAt, loc.timezone);
    const [found] = await getAvailableSlots(db, {
      orgId: input.orgId,
      serviceId: input.serviceId,
      locationId: loc.id,
      resourceId: input.resourceId,
      fromDate: day,
      toDate: day,
      now,
      excludeAppointmentId: input.excludeAppointmentId,
    });
    const slot = found?.slots.find((s) => s.startsAt.getTime() === input.startsAt.getTime());
    if (slot) return { locationId: loc.id, resourceIds: slot.resourceIds };
  }
  throw new BookingError("slot_unavailable", "That time is not available. Please pick another slot.", {
    startsAt: input.startsAt.toISOString(),
  });
}

async function upsertCustomer(
  tx: Tx,
  orgId: string,
  phoneE164: string,
  c: CreateBookingInput["customer"],
  now: Date,
) {
  const [existing] = await tx
    .select()
    .from(customers)
    .where(and(eq(customers.orgId, orgId), eq(customers.phoneE164, phoneE164)))
    .limit(1);
  if (existing) {
    const patch: Partial<typeof customers.$inferInsert> = { updatedAt: now };
    if (c.name && !existing.name) patch.name = c.name.slice(0, 120);
    if (c.email && !existing.email) patch.email = c.email.slice(0, 254);
    if (c.whatsappOptIn && !existing.whatsappOptInAt) patch.whatsappOptInAt = now;
    await tx.update(customers).set(patch).where(eq(customers.id, existing.id));
    return existing;
  }
  const [created] = await tx
    .insert(customers)
    .values({
      id: randomUUID(),
      orgId,
      phoneE164,
      name: c.name?.slice(0, 120) ?? null,
      email: c.email?.slice(0, 254) ?? null,
      whatsappOptInAt: c.whatsappOptIn ? now : null,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  if (!created) throw new Error("Customer insert returned no row");
  return created;
}

async function upsertVehicle(
  tx: Tx,
  orgId: string,
  customerId: string,
  regNumber: string,
  v: NonNullable<CreateBookingInput["vehicle"]>,
) {
  const [existing] = await tx
    .select({ id: vehicles.id })
    .from(vehicles)
    .where(
      and(eq(vehicles.orgId, orgId), eq(vehicles.customerId, customerId), eq(vehicles.regNumber, regNumber)),
    )
    .limit(1);
  if (existing) return existing.id;
  const id = randomUUID();
  await tx.insert(vehicles).values({
    id,
    orgId,
    customerId,
    regNumber,
    make: v.make ?? null,
    model: v.model ?? null,
    year: v.year ?? null,
    fuelType: v.fuelType ?? null,
  });
  return id;
}

// ---------------------------------------------------------------- reschedule

/**
 * Move a pending/confirmed booking to a new start (optionally another
 * stylist/bay). Same rules as a new booking; its own old time is ignored.
 */
export async function rescheduleBooking(
  db: Db,
  args: {
    orgId: string;
    appointmentId: string;
    startsAt: Date;
    resourceId?: string | undefined;
    actor: Actor;
    now?: Date | undefined;
  },
) {
  const now = args.now ?? new Date();
  const [appt] = await db
    .select()
    .from(appointments)
    .where(and(eq(appointments.orgId, args.orgId), eq(appointments.id, args.appointmentId)))
    .limit(1);
  if (!appt) throw new BookingError("not_found", "Booking not found", { appointmentId: args.appointmentId });
  if (!(BLOCKING_STATUSES as readonly string[]).includes(appt.status)) {
    throw new BookingError("invalid_transition", `Cannot reschedule a ${appt.status} booking`, {
      status: appt.status,
    });
  }
  const service = await loadService(db, args.orgId, appt.serviceId);
  const offered = await findOfferedSlot(
    db,
    {
      orgId: args.orgId,
      serviceId: appt.serviceId,
      startsAt: args.startsAt,
      locationId: appt.locationId,
      resourceId: args.resourceId,
      excludeAppointmentId: appt.id,
    },
    now,
  );
  // Prefer keeping the same stylist/bay when it is free.
  const candidates = [...offered.resourceIds].sort((a, b) =>
    a === appt.resourceId ? -1 : b === appt.resourceId ? 1 : 0,
  );
  const { startsAt, endsAt, block } = blockFor(
    args.startsAt,
    service.durationMin,
    service.bufferBeforeMin,
    service.bufferAfterMin,
  );

  return db.transaction(async (tx) => {
    for (const resourceId of candidates) {
      const [locked] = await tx
        .select({ id: resources.id })
        .from(resources)
        .where(and(eq(resources.orgId, args.orgId), eq(resources.id, resourceId)))
        .for("update");
      if (!locked) continue;
      const conflicts = await tx
        .select({ id: appointments.id })
        .from(appointments)
        .where(
          and(
            eq(appointments.resourceId, resourceId),
            ne(appointments.id, appt.id),
            lt(appointments.blockStartsAt, block.end),
            gt(appointments.blockEndsAt, block.start),
            blockingPredicate(now),
          ),
        );
      if (conflicts.length) continue;
      const [updated] = await tx
        .update(appointments)
        .set({
          resourceId,
          startsAt,
          endsAt,
          blockStartsAt: block.start,
          blockEndsAt: block.end,
          updatedAt: now,
        })
        .where(
          and(
            eq(appointments.id, appt.id),
            eq(appointments.orgId, args.orgId),
            inArray(appointments.status, [...BLOCKING_STATUSES]),
          ),
        )
        .returning();
      if (!updated) throw new BookingError("invalid_transition", "Booking changed while rescheduling");
      await audit(tx, args.orgId, args.actor, "reschedule", "appointment", appt.id, {
        from: appt.startsAt.toISOString(),
        to: startsAt.toISOString(),
        resourceId,
      });
      return updated;
    }
    throw new BookingError("slot_unavailable", "That time was just taken. Please pick another slot.", {
      startsAt: args.startsAt.toISOString(),
    });
  });
}

// ---------------------------------------------------------------- transitions

async function transition(
  db: Executor,
  orgId: string,
  appointmentId: string,
  event: AppointmentEvent,
  actor: Actor,
  now: Date,
  extraWhere?: ReturnType<typeof and>,
) {
  const [anySource] = appointmentMachine.fromStates(event);
  if (!anySource) throw new Error(`Event ${event} has no source states`);
  const target = appointmentMachine.transition(anySource, event);
  const updated = await db
    .update(appointments)
    .set({
      status: target,
      updatedAt: now,
      ...(event === "cancel" ? { cancelledAt: now } : {}),
      ...(event === "confirm" || event === "request" ? { holdExpiresAt: null } : {}),
    })
    .where(
      and(
        eq(appointments.orgId, orgId),
        eq(appointments.id, appointmentId),
        inArray(appointments.status, [...appointmentMachine.fromStates(event)]),
        extraWhere,
      ),
    )
    .returning();
  const [row] = updated;
  if (!row) {
    const [current] = await db
      .select({ status: appointments.status })
      .from(appointments)
      .where(and(eq(appointments.orgId, orgId), eq(appointments.id, appointmentId)))
      .limit(1);
    if (!current) throw new BookingError("not_found", "Booking not found", { appointmentId });
    throw new BookingError("invalid_transition", `Cannot ${event.replace("_", " ")} a ${current.status} booking`, {
      status: current.status,
    });
  }
  await audit(db, orgId, actor, event, "appointment", appointmentId, { to: target });
  return row;
}

/** Customer confirmed a held slot (e.g. tapped "Confirm" on WhatsApp). */
export async function confirmHold(
  db: Db,
  args: { orgId: string; appointmentId: string; actor: Actor; now?: Date },
) {
  const now = args.now ?? new Date();
  const prefs = await getBookingPreferences(db, args.orgId);
  const event: AppointmentEvent = prefs.autoConfirm ? "confirm" : "request";
  try {
    return await transition(
      db,
      args.orgId,
      args.appointmentId,
      event,
      args.actor,
      now,
      and(eq(appointments.status, "held"), gt(appointments.holdExpiresAt, now)),
    );
  } catch (err) {
    if (
      err instanceof BookingError &&
      err.code === "invalid_transition" &&
      (err.details?.status === "held" || err.details?.status === "expired")
    ) {
      throw new BookingError("hold_expired", "This slot hold expired. Please pick a time again.");
    }
    throw err;
  }
}

/** Shop owner/staff approves a pending booking. */
export function confirmBooking(
  db: Executor,
  args: { orgId: string; appointmentId: string; actor: Actor; now?: Date },
) {
  return transition(db, args.orgId, args.appointmentId, "confirm", args.actor, args.now ?? new Date());
}

export async function cancelBooking(
  db: Executor,
  args: {
    orgId: string;
    appointmentId: string;
    actor: Actor;
    now?: Date;
    /** Customers must respect the shop's cancellation cutoff; staff need not. */
    enforceCutoff?: boolean;
  },
) {
  const now = args.now ?? new Date();
  if (args.enforceCutoff) {
    const prefs = await getBookingPreferences(db, args.orgId);
    const [appt] = await db
      .select({ startsAt: appointments.startsAt })
      .from(appointments)
      .where(and(eq(appointments.orgId, args.orgId), eq(appointments.id, args.appointmentId)))
      .limit(1);
    if (!appt) throw new BookingError("not_found", "Booking not found");
    if (appt.startsAt.getTime() - now.getTime() < prefs.cancelCutoffMin * MINUTE) {
      throw new BookingError(
        "cancel_cutoff_passed",
        "It's too close to the appointment to cancel online. Please call the shop.",
      );
    }
  }
  return transition(db, args.orgId, args.appointmentId, "cancel", args.actor, now);
}

export function completeBooking(
  db: Executor,
  args: { orgId: string; appointmentId: string; actor: Actor; now?: Date },
) {
  return transition(db, args.orgId, args.appointmentId, "complete", args.actor, args.now ?? new Date());
}

export function markNoShow(
  db: Executor,
  args: { orgId: string; appointmentId: string; actor: Actor; now?: Date },
) {
  return transition(db, args.orgId, args.appointmentId, "mark_no_show", args.actor, args.now ?? new Date());
}

// ---------------------------------------------------------------- reads

/**
 * A customer's own upcoming bookings. `phone` must come from a verified
 * channel (WhatsApp sender id / OTP), never from free text the customer typed.
 */
export async function listCustomerUpcoming(
  db: Executor,
  args: { orgId: string; phone: string; now?: Date; limit?: number },
) {
  const now = args.now ?? new Date();
  const phoneE164 = normalizePhone(args.phone);
  return db
    .select({
      id: appointments.id,
      status: appointments.status,
      startsAt: appointments.startsAt,
      endsAt: appointments.endsAt,
      serviceName: services.name,
      resourceName: resources.name,
      locationName: locations.name,
    })
    .from(appointments)
    .innerJoin(customers, eq(customers.id, appointments.customerId))
    .innerJoin(services, eq(services.id, appointments.serviceId))
    .innerJoin(resources, eq(resources.id, appointments.resourceId))
    .innerJoin(locations, eq(locations.id, appointments.locationId))
    .where(
      and(
        eq(appointments.orgId, args.orgId),
        eq(customers.orgId, args.orgId),
        eq(customers.phoneE164, phoneE164),
        gte(appointments.endsAt, now),
        or(
          inArray(appointments.status, [...BLOCKING_STATUSES]),
          and(eq(appointments.status, "held"), gt(appointments.holdExpiresAt, now)),
        ),
      ),
    )
    .orderBy(asc(appointments.startsAt))
    .limit(Math.min(args.limit ?? 10, 50));
}

/** Owner view: bookings in a time range. */
export async function listBookings(
  db: Executor,
  args: {
    orgId: string;
    from: Date;
    to: Date;
    status?: string[] | undefined;
    limit?: number | undefined;
  },
) {
  return db
    .select({
      id: appointments.id,
      status: appointments.status,
      source: appointments.source,
      startsAt: appointments.startsAt,
      endsAt: appointments.endsAt,
      notes: appointments.notes,
      serviceName: services.name,
      resourceName: resources.name,
      customerName: customers.name,
      customerPhone: customers.phoneE164,
      vehicleReg: vehicles.regNumber,
    })
    .from(appointments)
    .innerJoin(services, eq(services.id, appointments.serviceId))
    .innerJoin(resources, eq(resources.id, appointments.resourceId))
    .innerJoin(customers, eq(customers.id, appointments.customerId))
    .leftJoin(vehicles, eq(vehicles.id, appointments.vehicleId))
    .where(
      and(
        eq(appointments.orgId, args.orgId),
        gte(appointments.startsAt, args.from),
        lt(appointments.startsAt, args.to),
        args.status?.length ? inArray(appointments.status, args.status) : undefined,
      ),
    )
    .orderBy(asc(appointments.startsAt))
    .limit(Math.min(args.limit ?? 200, 500));
}

// ---------------------------------------------------------------- audit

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
