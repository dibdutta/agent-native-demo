import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createTestDb } from "../test/test-db.js";
import { type Db, getAvailableSlots, rescheduleBooking, createBooking, cancelBooking } from "./booking.js";
import { seedDemoShop } from "./demo-seed.js";
import {
  addClosure,
  createShop,
  getShopOverview,
  removeClosure,
  setWeeklyHours,
  slugify,
  updateShop,
  upsertResource,
  upsertService,
} from "./shop.js";

const owner = { type: "user", ref: "owner@example.com" } as const;
const ist = (hhmm: string, date = "2027-01-04") => new Date(`${date}T${hhmm}:00+05:30`);
const NOW = ist("09:00");

let db: Db;
let close: () => Promise<void>;
beforeEach(async () => ({ db, close } = await createTestDb()));
afterEach(async () => close());

describe("createShop", () => {
  it("creates a garage from the starter template with a unique slug and shop code", async () => {
    const a = await createShop(db, { orgId: "o1", vertical: "garage", name: "Raju Motors", actor: owner });
    const b = await createShop(db, { orgId: "o2", vertical: "garage", name: "Raju Motors!", actor: owner });
    expect(a.slug).toBe("raju-motors");
    expect(b.slug).toBe("raju-motors-2");
    expect(a.shopCode).toBe("RAJUMO"); // readable for customers to type on WhatsApp
    expect(b.shopCode).toMatch(/^RAJUMO\d{2}$/); // de-duplicated

    const o = await getShopOverview(db, "o1");
    expect(o?.shop.vertical).toBe("garage");
    expect(o?.resources.map((r) => r.kind)).toEqual(["bay", "bay"]);
    expect(o?.services).toHaveLength(4);
    expect(o?.preferences.autoConfirm).toBe(false);
    expect(o?.hours.some((h) => h.weekday === 0)).toBe(false); // closed Sunday
  });

  it("allows one shop per org and validates the name", async () => {
    await createShop(db, { orgId: "o1", vertical: "salon", name: "Looks", actor: owner });
    await expect(createShop(db, { orgId: "o1", vertical: "salon", name: "Again", actor: owner })).rejects.toMatchObject({
      code: "invalid_input",
    });
    await expect(createShop(db, { orgId: "o9", vertical: "salon", name: "X", actor: owner })).rejects.toMatchObject({
      code: "invalid_input",
    });
  });

  it("slugifies names", () => {
    expect(slugify("  Glamour Studio & Spa ")).toBe("glamour-studio-spa");
    expect(slugify("!!")).toMatch(/^shop-/);
  });
});

describe("settings", () => {
  beforeEach(async () => {
    await seedDemoShop(db, { orgId: "salon", vertical: "salon" });
    await seedDemoShop(db, { orgId: "garage", vertical: "garage" });
  });

  it("updates profile, preferences and contacts", async () => {
    const o = await updateShop(db, {
      orgId: "salon",
      actor: owner,
      profile: { name: "Glamour Studio Unisex", brandColor: "#1F7A5C" },
      preferences: { autoConfirm: false, reminderOffsetsMin: [1440, 120] },
      contacts: [{ kind: "whatsapp", value: "+919800000002", label: "Bookings" }],
    });
    expect(o?.shop.name).toBe("Glamour Studio Unisex");
    expect(o?.preferences).toMatchObject({ autoConfirm: false, reminderOffsetsMin: [1440, 120], slotIntervalMin: 15 });
    expect(o?.contacts).toEqual([expect.objectContaining({ kind: "whatsapp", value: "+919800000002" })]);
    await expect(
      updateShop(db, { orgId: "salon", actor: owner, preferences: { slotIntervalMin: 1 } }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(
      updateShop(db, { orgId: "salon", actor: owner, profile: { brandColor: "green" } }),
    ).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("normalises contacts and location, drops duplicates, and rejects bad values without partial writes", async () => {
    const o = await updateShop(db, {
      orgId: "garage",
      actor: owner,
      location: { pincode: " 411026 ", mapUrl: "https://maps.app.goo.gl/abc123", address: "  " },
      contacts: [
        { kind: "phone", value: "020 2712 3456", label: "Landline" },
        { kind: "whatsapp", value: "98200 11223" },
        { kind: "whatsapp", value: "+91 98200 11223" }, // duplicate after normalising
        { kind: "email", value: "Hello@SharmaAuto.IN" },
        { kind: "website", value: "sharmaauto.in" },
        { kind: "instagram", value: "https://www.instagram.com/sharma.auto/" },
      ],
    });
    expect(o?.locations[0]).toMatchObject({ pincode: "411026", mapUrl: "https://maps.app.goo.gl/abc123", address: null });
    expect(o?.contacts.map((c) => [c.kind, c.value])).toEqual([
      ["phone", "020 2712 3456"],
      ["whatsapp", "+919820011223"],
      ["email", "hello@sharmaauto.in"],
      ["website", "https://sharmaauto.in/"],
      ["instagram", "@sharma.auto"],
    ]);

    for (const bad of [
      { contacts: [{ kind: "whatsapp" as const, value: "12345" }] },
      { contacts: [{ kind: "email" as const, value: "not-an-email" }] },
      { contacts: [{ kind: "website" as const, value: "javascript:alert(1)" }] },
      { location: { pincode: "41102" } },
      { location: { mapUrl: "http://maps.example.com" } },
    ]) {
      await expect(updateShop(db, { orgId: "garage", actor: owner, ...bad })).rejects.toMatchObject({ code: "invalid_input" });
    }
    const after = await getShopOverview(db, "garage");
    expect(after?.contacts).toHaveLength(5); // failed saves changed nothing
    expect(after?.locations[0]?.pincode).toBe("411026");
  });

  it("adds a service offered by chosen stylists only, and refuses other shops' staff", async () => {
    const salon = (await getShopOverview(db, "salon"))!;
    const garage = (await getShopOverview(db, "garage"))!;
    const riya = salon.resources.find((r) => r.name === "Riya")!.id;
    const { id } = await upsertService(db, {
      orgId: "salon",
      actor: owner,
      name: "Keratin Treatment",
      durationMin: 120,
      priceRupees: 3500,
      resourceIds: [riya],
    });
    const after = (await getShopOverview(db, "salon"))!;
    expect(after.services.find((s) => s.id === id)).toMatchObject({ priceRupees: 3500, resourceIds: [riya] });

    await expect(
      upsertService(db, { orgId: "salon", actor: owner, id, resourceIds: [garage.resources[0]!.id] }),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(
      upsertService(db, { orgId: "garage", actor: owner, id, name: "Hijack" }),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("adds a stylist who can do every service by default", async () => {
    const { id } = await upsertResource(db, { orgId: "salon", actor: owner, name: "Meena" });
    const o = (await getShopOverview(db, "salon"))!;
    expect(o.resources.find((r) => r.id === id)).toMatchObject({ kind: "staff", serviceIds: expect.any(Array) });
    expect(o.resources.find((r) => r.id === id)!.serviceIds).toHaveLength(o.services.length);
  });

  it("replaces weekly hours and rejects overlaps", async () => {
    await setWeeklyHours(db, {
      orgId: "salon",
      actor: owner,
      hours: [
        { weekday: 1, startTime: "11:00", endTime: "14:00" },
        { weekday: 1, startTime: "16:00", endTime: "20:00" },
      ],
    });
    const o = (await getShopOverview(db, "salon"))!;
    expect(o.hours.filter((h) => h.resourceId === null)).toHaveLength(2);
    await expect(
      setWeeklyHours(db, {
        orgId: "salon",
        actor: owner,
        hours: [
          { weekday: 1, startTime: "11:00", endTime: "14:00" },
          { weekday: 1, startTime: "13:00", endTime: "15:00" },
        ],
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("blocks and unblocks time for the whole shop", async () => {
    const salon = (await getShopOverview(db, "salon"))!;
    const haircut = salon.services.find((s) => s.name === "Haircut (Men)")!.id;
    const slots = async () =>
      (await getAvailableSlots(db, { orgId: "salon", serviceId: haircut, fromDate: "2027-01-04", toDate: "2027-01-04", now: NOW }))[0]!
        .slots.length;
    const before = await slots();
    const { id } = await addClosure(db, { orgId: "salon", actor: owner, startsAt: ist("00:00"), endsAt: ist("23:59"), reason: "Diwali" });
    expect(await slots()).toBe(0);
    await expect(removeClosure(db, { orgId: "garage", actor: owner, id })).rejects.toMatchObject({ code: "not_found" });
    await removeClosure(db, { orgId: "salon", actor: owner, id });
    expect(await slots()).toBe(before);
  });
});

describe("rescheduleBooking", () => {
  it("moves a booking, can overlap its own old time, and refuses taken or closed slots", async () => {
    const seeded = await seedDemoShop(db, { orgId: "salon", vertical: "salon" });
    if (!seeded.created) throw new Error("seed");
    const [riya] = seeded.resourceIds;
    const haircut = seeded.serviceIds[0]!;
    const book = (startsAt: Date, phone: string) =>
      createBooking(db, {
        orgId: "salon",
        serviceId: haircut,
        resourceId: riya,
        startsAt,
        customer: { phone },
        source: "admin",
        actor: owner,
        now: NOW,
      });
    const a = await book(ist("10:00"), "9876500001");
    await book(ist("11:00"), "9876500002");

    const moved = await rescheduleBooking(db, { orgId: "salon", appointmentId: a.id, startsAt: ist("10:15"), actor: owner, now: NOW });
    expect(moved.startsAt).toEqual(ist("10:15"));
    expect(moved.resourceId).toBe(riya);

    // 10:45 for Riya collides with the 11:00 booking (30 min + 10 min cleanup) → Arjun takes it.
    const toArjun = await rescheduleBooking(db, { orgId: "salon", appointmentId: a.id, startsAt: ist("10:45"), actor: owner, now: NOW });
    expect(toArjun.resourceId).not.toBe(riya);

    await expect(
      rescheduleBooking(db, { orgId: "salon", appointmentId: a.id, startsAt: ist("10:45"), resourceId: riya, actor: owner, now: NOW }),
    ).rejects.toMatchObject({ code: "slot_unavailable" });

    await cancelBooking(db, { orgId: "salon", appointmentId: a.id, actor: owner, now: NOW });
    await expect(
      rescheduleBooking(db, { orgId: "salon", appointmentId: a.id, startsAt: ist("15:00"), actor: owner, now: NOW }),
    ).rejects.toMatchObject({ code: "invalid_transition" });
  });
});
