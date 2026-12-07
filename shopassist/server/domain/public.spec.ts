import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import * as schema from "../db/schema.js";

import { callReceptionistTool, createReceptionistTools } from "../receptionist/tools.js";
import { createTestDb } from "../test/test-db.js";
import type { Db } from "./booking.js";
import { seedDemoShop } from "./demo-seed.js";
import { bookPublic, findPublicShop, findPublicSlots, getPublicShopView, WEB_BOOKING_LIMIT } from "./public.js";

const ist = (hhmm: string, date = "2027-01-04") => new Date(`${date}T${hhmm}:00+05:30`); // Monday
const NOW = ist("08:00");

let db: Db;
let close: () => Promise<void>;
let garage: { serviceIds: string[]; resourceIds: string[] };

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  await seedDemoShop(db, { orgId: "salon", vertical: "salon" });
  const g = await seedDemoShop(db, { orgId: "garage", vertical: "garage" });
  if (!g.created) throw new Error("seed");
  garage = g;
});
afterEach(async () => close());

describe("public shop view", () => {
  it("finds shops by slug only, and rejects odd slugs", async () => {
    expect((await findPublicShop(db, "sharma-auto-works"))?.orgId).toBe("garage");
    expect(await findPublicShop(db, "nope")).toBeNull();
    expect(await findPublicShop(db, "../etc")).toBeNull();
    expect(await findPublicShop(db, "Sharma-Auto-Works")).toBeNull();
  });

  it("shows profile, contacts, hours and services but no internal ids or settings", async () => {
    const v = await getPublicShopView(db, "garage", NOW);
    expect(v).toMatchObject({ name: "Sharma Auto Works", vertical: "garage", city: "Pune", booking: { needsVehicle: true } });
    expect(v.contacts.length).toBeGreaterThan(0);
    expect(v.hours[0]?.spans).toEqual([]); // garage closed on Sunday
    expect(v.services[0]).toHaveProperty("priceRupees");
    // The test org id is "garage" (same word as the vertical), so drop the vertical before checking.
    const json = JSON.stringify({ ...v, vertical: undefined });
    expect(json).not.toMatch(/orgId|org_id|"garage"|minNoticeMin|cancelCutoff|audit|customer|phoneE164/);
  });

  it("only offers slots inside the booking window", async () => {
    const serviceId = garage.serviceIds[0]!;
    const ok = await findPublicSlots(db, "garage", { serviceId, date: "2027-01-05" }, NOW);
    expect(ok.slots.length).toBeGreaterThan(0);
    expect((await findPublicSlots(db, "garage", { serviceId, date: "2027-01-03" }, NOW)).slots).toEqual([]);
    expect((await findPublicSlots(db, "garage", { serviceId, date: "2028-01-05" }, NOW)).slots).toEqual([]);
    await expect(findPublicSlots(db, "garage", { serviceId, date: "tomorrow" }, NOW)).rejects.toMatchObject({
      code: "invalid_input",
    });
  });
});

describe("empty slot lists say why", () => {
  it("separates closed days, the booking window, and services nobody can take", async () => {
    const serviceId = garage.serviceIds[0]!;
    expect(await findPublicSlots(db, "garage", { serviceId, date: "2027-01-10" }, NOW)).toMatchObject({
      slots: [],
      reason: "closed", // Sunday
      note: expect.stringContaining("Sun, 10 Jan"),
    });
    expect((await findPublicSlots(db, "garage", { serviceId, date: "2028-01-05" }, NOW)).reason).toBe("outside_booking_window");
    expect((await getPublicShopView(db, "garage", NOW)).booking.online).toBe(true);

    await db.update(schema.resources).set({ active: false }).where(eq(schema.resources.orgId, "garage"));
    expect(await findPublicSlots(db, "garage", { serviceId, date: "2027-01-05" }, NOW)).toMatchObject({
      slots: [],
      reason: "not_bookable_online",
    });
    const v = await getPublicShopView(db, "garage", NOW);
    expect(v.booking.online).toBe(false);
    expect(v.services.every((s) => s.resourceIds.length === 0)).toBe(true);
  });
});

describe("bookPublic", () => {
  it("books through the same engine, needs a vehicle for garages, and caps bookings per number", async () => {
    const serviceId = garage.serviceIds[0]!;
    const { slots } = await findPublicSlots(db, "garage", { serviceId, date: "2027-01-05" }, NOW);
    const base = { serviceId, name: "Priya Nair", phone: "98200 11223" };

    await expect(bookPublic(db, "garage", { ...base, startsAt: slots[0]!.startsAt }, NOW)).rejects.toMatchObject({
      code: "invalid_input",
    }); // no vehicle

    const vehicle = { regNumber: "MH14CD5678" };
    const { booking: first, accessToken } = await bookPublic(db, "garage", { ...base, vehicle, startsAt: slots[0]!.startsAt }, NOW);
    expect(first).toMatchObject({ status: "pending", reference: expect.stringMatching(/^[0-9A-F]{8}$/) });
    expect(accessToken).toMatch(/^[A-Za-z0-9_-]{43}$/);

    // the same time on the same bay is gone; the other bay is taken next
    const { booking: again } = await bookPublic(db, "garage", { ...base, vehicle, startsAt: slots[0]!.startsAt }, NOW);
    expect(again.with).not.toBe(first.with);
    await expect(
      bookPublic(db, "garage", { ...base, vehicle, startsAt: slots[0]!.startsAt, phone: "9811111111" }, NOW),
    ).rejects.toMatchObject({ code: "slot_unavailable" });

    for (let i = 2; i < WEB_BOOKING_LIMIT; i++) {
      await bookPublic(db, "garage", { ...base, vehicle, startsAt: slots[i * 2]!.startsAt }, NOW);
    }
    await expect(
      bookPublic(db, "garage", { ...base, vehicle, startsAt: slots[slots.length - 1]!.startsAt }, NOW),
    ).rejects.toMatchObject({ code: "invalid_input", details: { field: "phone" } });

    await expect(bookPublic(db, "garage", { ...base, name: " ", vehicle, startsAt: slots[1]!.startsAt }, NOW)).rejects.toMatchObject({
      code: "invalid_input",
    });
  });
});

describe("web chat tools", () => {
  it("leave out tools that trust the typed-in phone number", async () => {
    const web = createReceptionistTools(db, { orgId: "salon", phone: "9876543210", channel: "web" }, { now: () => NOW });
    expect(Object.keys(web).sort()).toEqual(["confirm_booking", "find_slots", "get_shop_info", "handoff_to_human", "hold_slot"]);
    expect(await callReceptionistTool(web, "my_bookings", {})).toMatchObject({ ok: false, code: "unknown_tool" });
    expect(await callReceptionistTool(web, "cancel_my_booking", { appointmentId: "x" })).toMatchObject({
      ok: false,
      code: "unknown_tool",
    });
  });
});
