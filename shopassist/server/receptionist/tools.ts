/**
 * Customer Receptionist tools: the ONLY capabilities an anonymous customer
 * (WhatsApp / public web chat) can reach.
 *
 * Security model:
 * - The session (shop orgId + customer phone) is fixed by routing code: the
 *   WhatsApp sender number / verified OTP and the shop code. It never comes
 *   from tool arguments or model output.
 * - Every schema is strict: unknown keys (orgId, phone, …) are rejected.
 * - "My bookings" style tools only ever touch rows owned by the session's
 *   customer; other ids return the same not_found as unknown ids.
 * - Tools call the same server/domain functions as the owner actions, so
 *   hours, buffers, holds and double-booking protection are identical.
 */
import { randomUUID } from "node:crypto";

import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";

import * as schema from "../db/schema.js";
import { type Db, cancelBooking, confirmHold, createBooking, listCustomerUpcoming } from "../domain/booking.js";
import { BookingError } from "../domain/errors.js";
import { normalizePhone } from "../domain/normalize.js";
import {
  assertWebBookingLimit,
  dateLabel,
  describeBooking,
  findPublicSlots,
  getPublicShopView,
  timeLabel,
} from "../domain/public.js";

export interface CustomerSession {
  orgId: string;
  /** WhatsApp: the verified sender (wa_id). Web: typed by the visitor, NOT verified. */
  phone: string;
  channel: "whatsapp" | "web";
  /** Web only: true when the customer came in with their private booking link. */
  verified?: boolean;
}

/**
 * Tools that read or change a customer's existing bookings need a verified
 * phone number. On the web the number is only typed in, so they are left out:
 * otherwise anyone could type someone else's number and see or cancel their
 * bookings. (Web OTP can add them back later.)
 */
const VERIFIED_PHONE_ONLY = new Set(["my_bookings", "cancel_my_booking"]);


export interface ReceptionistTool {
  description: string;
  schema: z.ZodTypeAny;
  /** Receives schema-validated args (see callReceptionistTool). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  execute: (args: any) => Promise<unknown>;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MAX_SLOTS = 12;

export function createReceptionistTools(db: Db, session: CustomerSession, opts: { now?: () => Date } = {}) {
  const now = opts.now ?? (() => new Date());
  const phoneE164 = normalizePhone(session.phone);
  const actor = { type: "customer", ref: phoneE164 } as const;
  const { orgId } = session;

  async function location() {
    const [loc] = await db
      .select()
      .from(schema.locations)
      .where(and(eq(schema.locations.orgId, orgId), eq(schema.locations.active, true)))
      .orderBy(asc(schema.locations.createdAt))
      .limit(1);
    if (!loc) throw new BookingError("not_found", "This shop isn't taking bookings right now.");
    return loc;
  }

  /** Load an appointment only if it belongs to this session's customer. */
  async function ownAppointment(appointmentId: string) {
    const [row] = await db
      .select({ id: schema.appointments.id, startsAt: schema.appointments.startsAt })
      .from(schema.appointments)
      .innerJoin(schema.customers, eq(schema.customers.id, schema.appointments.customerId))
      .where(
        and(
          eq(schema.appointments.orgId, orgId),
          eq(schema.appointments.id, appointmentId),
          eq(schema.customers.orgId, orgId),
          eq(schema.customers.phoneE164, phoneE164),
        ),
      )
      .limit(1);
    if (!row) throw new BookingError("not_found", "I couldn't find that booking for your number.");
    return row;
  }

  const tools = {
    get_shop_info: {
      description:
        "Shop details for answering questions: name, address, contacts, opening hours, services (id, duration, price in ₹) and stylists/bays (id, name).",
      schema: z.strictObject({}),
      execute: async () => {
        const v = await getPublicShopView(db, orgId, now());
        return {
          name: v.name,
          type: v.vertical,
          description: v.description,
          address: [v.address, v.city, v.pincode].filter(Boolean).join(", "),
          mapUrl: v.mapUrl,
          contacts: v.contacts,
          openingHours: v.hours.map(
            (h) => `${WEEKDAYS[h.weekday]}: ${h.spans.length ? h.spans.map((x) => `${x.start}–${x.end}`).join(", ") : "closed"}`,
          ),
          services: v.services.map((x) => ({
            id: x.id,
            name: x.name,
            durationMin: x.durationMin,
            price: x.priceRupees === null ? "on inspection" : `₹${x.priceRupees}`,
          })),
          [v.vertical === "garage" ? "bays" : "stylists"]: v.resources,
          needsVehicle: v.booking.needsVehicle,
          bookingWindow: `${v.booking.today} to ${v.booking.lastDate}`,
        };
      },
    },

    find_slots: {
      description:
        "Free start times for a service on one date (shop's local date). Returns up to 12 slots with startsAt (ISO) and a label. Optionally for one stylist/bay. When there are none, also returns reason (not_bookable_online | closed | outside_booking_window | fully_booked) and a note to pass on.",
      schema: z.strictObject({
        serviceId: z.string().min(1).describe("Service id from get_shop_info"),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("Local date YYYY-MM-DD"),
        resourceId: z.string().min(1).optional().describe("Preferred stylist/bay id; omit for anyone"),
        after: z
          .string()
          .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
          .optional()
          .describe('Only slots at or after this local time, e.g. "17:00" for evening'),
      }),
      execute: async (args: { serviceId: string; date: string; resourceId?: string; after?: string }) => {
        const found = await findPublicSlots(db, orgId, args, now());
        return { ...found, slots: found.slots.slice(0, MAX_SLOTS) };
      },
    },

    hold_slot: {
      description:
        "Hold a slot for this customer for a few minutes while they confirm. Garages need the vehicle registration number. Returns appointmentId and a summary to read back.",
      schema: z.strictObject({
        serviceId: z.string().min(1),
        startsAt: z.string().datetime({ offset: true }).describe("startsAt from find_slots"),
        resourceId: z.string().min(1).optional(),
        customerName: z.string().min(1).max(80).optional(),
        vehicle: z
          .strictObject({
            regNumber: z.string().min(4).max(16),
            make: z.string().max(40).optional(),
            model: z.string().max(40).optional(),
          })
          .optional(),
        notes: z.string().max(300).optional().describe("Problem description or request, in the customer's words"),
      }),
      execute: async (args: {
        serviceId: string;
        startsAt: string;
        resourceId?: string;
        customerName?: string;
        vehicle?: { regNumber: string; make?: string; model?: string };
        notes?: string;
      }) => {
        const loc = await location();
        if (session.channel === "web") await assertWebBookingLimit(db, orgId, phoneE164, now());
        const appt = await createBooking(db, {
          orgId,
          serviceId: args.serviceId,
          startsAt: new Date(args.startsAt),
          locationId: loc.id,
          resourceId: args.resourceId,
          customer: { phone: phoneE164, name: args.customerName, whatsappOptIn: session.channel === "whatsapp" },
          vehicle: args.vehicle,
          notes: args.notes,
          source: session.channel,
          hold: true,
          actor,
          now: now(),
        });
        return {
          appointmentId: appt.id,
          status: appt.status,
          holdExpiresAt: appt.holdExpiresAt?.toISOString() ?? null,
          summary: `${dateLabel(appt.startsAt, loc.timezone)}, ${timeLabel(appt.startsAt, loc.timezone)}`,
          nextStep: "Ask the customer to confirm, then call confirm_booking.",
        };
      },
    },

    confirm_booking: {
      description: "Confirm a slot this customer is holding (after they say yes).",
      schema: z.strictObject({ appointmentId: z.string().min(1) }),
      execute: async (args: { appointmentId: string }) => {
        await ownAppointment(args.appointmentId);
        const appt = await confirmHold(db, { orgId, appointmentId: args.appointmentId, actor, now: now() });
        const loc = await location();
        const booking = await describeBooking(db, orgId, appt.id, loc.timezone);
        return {
          appointmentId: appt.id,
          ...booking,
          message:
            appt.status === "confirmed"
              ? "Booking confirmed."
              : "Request sent. The shop will confirm shortly.",
        };
      },
    },

    my_bookings: {
      description: "This customer's upcoming bookings at this shop.",
      schema: z.strictObject({}),
      execute: async () => {
        const loc = await location();
        const rows = await listCustomerUpcoming(db, { orgId, phone: phoneE164, now: now(), limit: 10 });
        return {
          bookings: rows.map((b) => ({
            appointmentId: b.id,
            status: b.status,
            service: b.serviceName,
            with: b.resourceName,
            when: `${dateLabel(b.startsAt, loc.timezone)}, ${timeLabel(b.startsAt, loc.timezone)}`,
          })),
        };
      },
    },

    cancel_my_booking: {
      description: "Cancel one of this customer's own bookings (respects the shop's cancellation cutoff).",
      schema: z.strictObject({ appointmentId: z.string().min(1) }),
      execute: async (args: { appointmentId: string }) => {
        await ownAppointment(args.appointmentId);
        const appt = await cancelBooking(db, {
          orgId,
          appointmentId: args.appointmentId,
          actor,
          enforceCutoff: true,
          now: now(),
        });
        return { appointmentId: appt.id, status: appt.status };
      },
    },

    handoff_to_human: {
      description:
        "Ask a person at the shop to take over (complaints, special requests, prices on inspection, anything you can't do).",
      schema: z.strictObject({ reason: z.string().min(3).max(300) }),
      execute: async (args: { reason: string }) => {
        await db.insert(schema.auditLog).values({
          id: randomUUID(),
          orgId,
          actorType: "customer",
          actorRef: phoneE164,
          action: "handoff-to-human",
          entity: "conversation",
          entityId: null,
          details: { reason: args.reason, channel: session.channel },
        });
        return { message: "I've asked the shop team to reply to you here." };
      },
    },
  } satisfies Record<string, ReceptionistTool>;

  if (session.channel === "web" && !session.verified) {
    for (const name of VERIFIED_PHONE_ONLY) delete (tools as Partial<typeof tools>)[name as keyof typeof tools];
  }
  return tools;
}

export type ReceptionistTools = ReturnType<typeof createReceptionistTools>;
export type ReceptionistToolName = keyof ReceptionistTools;

/**
 * Small models often fill optional fields with "", " " or null to mean
 * "no preference". Treat those as not given (recursively for objects).
 */
export function dropBlankArgs(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (v === null || v === undefined) continue;
    if (typeof v === "string" && !v.trim()) continue;
    out[k] = typeof v === "string" ? v.trim() : dropBlankArgs(v);
  }
  return out;
}

/**
 * Validate and run one tool call from the model. Domain errors come back as
 * data the model can relay; unexpected errors are not leaked.
 */
export async function callReceptionistTool(
  tools: ReceptionistTools,
  name: string,
  rawArgs: unknown,
): Promise<{ ok: true; result: unknown } | { ok: false; code: string; message: string }> {
  if (!Object.prototype.hasOwnProperty.call(tools, name)) {
    return { ok: false, code: "unknown_tool", message: `No tool named ${name}` };
  }
  const tool = tools[name as ReceptionistToolName] as ReceptionistTool;
  const parsed = tool.schema.safeParse(dropBlankArgs(rawArgs ?? {}));
  if (!parsed.success) {
    return { ok: false, code: "invalid_input", message: parsed.error.issues.map((i) => i.message).join("; ") };
  }
  try {
    return { ok: true, result: await tool.execute(parsed.data) };
  } catch (err) {
    if (err instanceof BookingError) return { ok: false, code: err.code, message: err.message };
    console.error("[receptionist] tool failed", name, err);
    return { ok: false, code: "internal_error", message: "Something went wrong. Please try again." };
  }
}
