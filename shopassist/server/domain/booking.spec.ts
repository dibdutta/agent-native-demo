import { randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import * as schema from "../db/schema.js";
import { createTestDb } from "../test/test-db.js";
import {
  type Db,
  cancelBooking,
  completeBooking,
  confirmBooking,
  confirmHold,
  createBooking,
  findShopByCode,
  findShopBySlug,
  getAvailableSlots,
  listBookings,
  listCustomerUpcoming,
} from "./booking.js";
import { seedDemoShop } from "./demo-seed.js";

const SALON_ORG = "org_salon";
const GARAGE_ORG = "org_garage";
const MONDAY = "2027-01-04";
const ist = (hhmm: string, date = MONDAY) => new Date(`${date}T${hhmm}:00+05:30`);
const NOW = ist("09:00");
const system = { type: "system" } as const;
const customer = (phone = "98765 43210") => ({ phone, name: "Priya" });

let db: Db;
let close: () => Promise<void>;
let salon: { serviceIds: string[]; resourceIds: string[]; locationId: string };
let garage: { serviceIds: string[]; resourceIds: string[]; locationId: string };

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const s = await seedDemoShop(db, { orgId: SALON_ORG, vertical: "salon" });
  const g = await seedDemoShop(db, { orgId: GARAGE_ORG, vertical: "garage" });
  if (!s.created || !g.created) throw new Error("seed failed");
  salon = s;
  garage = g;
});
afterEach(async () => close());

const haircut = () => salon.serviceIds[0]!; // 30 min + 10 min cleanup
const riya = () => salon.resourceIds[0]!;
const arjun = () => salon.resourceIds[1]!;

/** Slots for the shop's single location. */
async function slotsFor(req: Parameters<typeof getAvailableSlots>[1]) {
  const [loc] = await getAvailableSlots(db, req);
  if (!loc) throw new Error("no location");
  return loc.slots;
}

describe("tenant resolution", () => {
  it("finds shops by slug and WhatsApp code", async () => {
    expect((await findShopBySlug(db, "Glamour-Studio"))?.orgId).toBe(SALON_ORG);
    expect((await findShopByCode(db, " sharma7 "))?.orgId).toBe(GARAGE_ORG);
    expect(await findShopByCode(db, "NOPE")).toBeNull();
  });
});

describe("availability", () => {
  it("offers Monday slots from 10:00 with both stylists, respecting 1h notice", async () => {
    const slots = await slotsFor({
      orgId: SALON_ORG,
      serviceId: haircut(),
      fromDate: MONDAY,
      toDate: MONDAY,
      now: NOW,
    });
    expect(slots[0]!.startsAt).toEqual(ist("10:00"));
    expect(slots[0]!.resourceIds.sort()).toEqual([riya(), arjun()].sort());
    // Last start: service must end by 20:00.
    expect(slots[slots.length - 1]!.startsAt).toEqual(ist("19:30"));
  });

  it("is closed on Tuesday (salon weekly off)", async () => {
    const slots = await slotsFor({
      orgId: SALON_ORG,
      serviceId: haircut(),
      fromDate: "2027-01-05",
      toDate: "2027-01-05",
      now: NOW,
    });
    expect(slots).toEqual([]);
  });

  it("removes a stylist during their leave", async () => {
    await db.insert(schema.availabilityExceptions).values({
      id: randomUUID(),
      orgId: SALON_ORG,
      locationId: salon.locationId,
      resourceId: riya(),
      startsAt: ist("15:00"),
      endsAt: ist("17:00"),
      reason: "Doctor appointment",
    });
    const slots = await slotsFor({
      orgId: SALON_ORG,
      serviceId: haircut(),
      fromDate: MONDAY,
      toDate: MONDAY,
      now: NOW,
    });
    const at15 = slots.find((s) => s.startsAt.getTime() === ist("15:00").getTime())!;
    expect(at15.resourceIds).toEqual([arjun()]);
  });
});

describe("createBooking", () => {
  const book = (over: Partial<Parameters<typeof createBooking>[1]> = {}) =>
    createBooking(db, {
      orgId: SALON_ORG,
      serviceId: haircut(),
      startsAt: ist("10:00"),
      customer: customer(),
      source: "web",
      actor: system,
      now: NOW,
      ...over,
    });

  it("fills free stylists, then refuses the slot (no double booking)", async () => {
    const first = await book();
    const second = await book({ customer: customer("9876500002") });
    expect(first.status).toBe("confirmed"); // salon auto-confirms
    expect(new Set([first.resourceId, second.resourceId])).toEqual(new Set([riya(), arjun()]));
    await expect(book({ customer: customer("9876500003") })).rejects.toMatchObject({
      code: "slot_unavailable",
    });
  });

  it("honours service buffers for a specific stylist", async () => {
    await book({ resourceId: riya(), startsAt: ist("12:00") }); // blocks 12:00–12:40
    await expect(book({ resourceId: riya(), startsAt: ist("12:30") })).rejects.toMatchObject({
      code: "slot_unavailable",
    });
    const ok = await book({ resourceId: riya(), startsAt: ist("12:45") });
    expect(ok.resourceId).toBe(riya());
  });

  it("rejects times outside opening hours or not on the slot grid", async () => {
    for (const startsAt of [ist("21:00"), ist("10:00", "2027-01-05"), ist("10:07"), ist("09:30")]) {
      await expect(book({ startsAt })).rejects.toMatchObject({ code: "slot_unavailable" });
    }
  });

  it("normalises the phone and reuses the customer record", async () => {
    await book({ customer: { phone: "+91 98765-43210", name: "Priya" } });
    await book({ customer: { phone: "09876543210" }, startsAt: ist("11:00") });
    const rows = await db.select().from(schema.customers);
    expect(rows.filter((c) => c.orgId === SALON_ORG)).toHaveLength(1);
    expect(rows[0]?.phoneE164).toBe("+919876543210");
  });

  it("holds a slot, blocks others, and frees it once the hold expires", async () => {
    const held = await book({ resourceId: riya(), startsAt: ist("14:00"), hold: true, source: "whatsapp" });
    expect(held.status).toBe("held");
    await expect(
      book({ resourceId: riya(), startsAt: ist("14:00"), customer: customer("9876500009") }),
    ).rejects.toMatchObject({ code: "slot_unavailable" });

    const later = new Date(NOW.getTime() + 6 * 60_000); // hold is 5 min
    const taken = await book({
      resourceId: riya(),
      startsAt: ist("14:00"),
      customer: customer("9876500009"),
      now: later,
    });
    expect(taken.status).toBe("confirmed");
    await expect(
      confirmHold(db, { orgId: SALON_ORG, appointmentId: held.id, actor: system, now: later }),
    ).rejects.toMatchObject({ code: "hold_expired" }); // expired when the new booking took the slot
  });

  it("confirms a hold while it is still valid, and refuses after expiry", async () => {
    const held = await book({ startsAt: ist("16:00"), hold: true });
    const confirmed = await confirmHold(db, {
      orgId: SALON_ORG,
      appointmentId: held.id,
      actor: { type: "customer", ref: "+919876543210" },
      now: new Date(NOW.getTime() + 60_000),
    });
    expect(confirmed.status).toBe("confirmed");
    expect(confirmed.holdExpiresAt).toBeNull();

    const held2 = await book({ startsAt: ist("17:00"), hold: true });
    await expect(
      confirmHold(db, {
        orgId: SALON_ORG,
        appointmentId: held2.id,
        actor: system,
        now: new Date(NOW.getTime() + 10 * 60_000),
      }),
    ).rejects.toMatchObject({ code: "hold_expired" });
  });

  it("writes an audit entry for each booking", async () => {
    const appt = await book();
    const log = (await db.select().from(schema.auditLog)).filter((e) => e.entity === "appointment");
    expect(log).toEqual([
      expect.objectContaining({ orgId: SALON_ORG, action: "create-booking", entityId: appt.id }),
    ]);
  });
});

describe("garage bookings", () => {
  const generalService = () => garage.serviceIds[0]!; // 4 hours

  it("requires a vehicle registration number", async () => {
    await expect(
      createBooking(db, {
        orgId: GARAGE_ORG,
        serviceId: generalService(),
        startsAt: ist("11:00"),
        customer: customer(),
        source: "whatsapp",
        actor: system,
        now: NOW,
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("creates a pending booking (manual approval) that the owner confirms and completes", async () => {
    const appt = await createBooking(db, {
      orgId: GARAGE_ORG,
      serviceId: generalService(),
      startsAt: ist("11:00"),
      customer: customer(),
      vehicle: { regNumber: "mh 12 ab-1234", make: "Maruti", model: "Swift", fuelType: "petrol" },
      source: "whatsapp",
      actor: system,
      now: NOW,
    });
    expect(appt.status).toBe("pending");
    const [vehicle] = await db.select().from(schema.vehicles);
    expect(vehicle?.regNumber).toBe("MH12AB1234");

    const owner = { type: "user", ref: "owner@sharma.example" } as const;
    expect((await confirmBooking(db, { orgId: GARAGE_ORG, appointmentId: appt.id, actor: owner, now: NOW })).status).toBe(
      "confirmed",
    );
    expect((await completeBooking(db, { orgId: GARAGE_ORG, appointmentId: appt.id, actor: owner })).status).toBe(
      "completed",
    );
    await expect(
      cancelBooking(db, { orgId: GARAGE_ORG, appointmentId: appt.id, actor: owner }),
    ).rejects.toMatchObject({ code: "invalid_transition" });
  });
});

describe("cancellation", () => {
  it("enforces the cutoff for customers but not for staff, and frees the slot", async () => {
    const appt = await createBooking(db, {
      orgId: SALON_ORG,
      serviceId: haircut(),
      resourceId: riya(),
      startsAt: ist("10:00"),
      customer: customer(),
      source: "web",
      actor: system,
      now: NOW,
    });
    await expect(
      cancelBooking(db, {
        orgId: SALON_ORG,
        appointmentId: appt.id,
        actor: { type: "customer", ref: "+919876543210" },
        enforceCutoff: true, // 60 min before; cutoff is 120
        now: NOW,
      }),
    ).rejects.toMatchObject({ code: "cancel_cutoff_passed" });

    const cancelled = await cancelBooking(db, {
      orgId: SALON_ORG,
      appointmentId: appt.id,
      actor: { type: "user", ref: "owner@glamour.example" },
      now: NOW,
    });
    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.cancelledAt).not.toBeNull();

    const slots = await slotsFor({
      orgId: SALON_ORG,
      serviceId: haircut(),
      resourceId: riya(),
      fromDate: MONDAY,
      toDate: MONDAY,
      now: NOW,
    });
    expect(slots[0]!.startsAt).toEqual(ist("10:00"));
  });
});

describe("tenant isolation", () => {
  it("never lets one shop read or change another shop's data", async () => {
    const appt = await createBooking(db, {
      orgId: SALON_ORG,
      serviceId: haircut(),
      startsAt: ist("10:00"),
      customer: customer(),
      source: "web",
      actor: system,
      now: NOW,
    });
    const asGarage = { orgId: GARAGE_ORG, appointmentId: appt.id, actor: system, now: NOW };

    await expect(cancelBooking(db, asGarage)).rejects.toMatchObject({ code: "not_found" });
    await expect(confirmBooking(db, asGarage)).rejects.toMatchObject({ code: "not_found" });
    expect(await listCustomerUpcoming(db, { orgId: GARAGE_ORG, phone: "9876543210", now: NOW })).toEqual([]);
    expect(
      await listBookings(db, { orgId: GARAGE_ORG, from: ist("00:00"), to: ist("23:59") }),
    ).toEqual([]);
    // Salon service id used under the garage org is invisible.
    await expect(
      getAvailableSlots(db, { orgId: GARAGE_ORG, serviceId: haircut(), fromDate: MONDAY, toDate: MONDAY, now: NOW }),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(
      createBooking(db, {
        orgId: GARAGE_ORG,
        serviceId: haircut(),
        startsAt: ist("10:00"),
        customer: customer(),
        vehicle: { regNumber: "MH12AB1234" },
        source: "web",
        actor: system,
        now: NOW,
      }),
    ).rejects.toMatchObject({ code: "not_found" });

    // The owning shop still sees it.
    const mine = await listCustomerUpcoming(db, { orgId: SALON_ORG, phone: "+919876543210", now: NOW });
    expect(mine.map((b) => b.id)).toEqual([appt.id]);
  });
});
