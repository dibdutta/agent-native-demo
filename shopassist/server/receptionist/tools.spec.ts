import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createTestDb } from "../test/test-db.js";
import type { Db } from "../domain/booking.js";
import { seedDemoShop } from "../domain/demo-seed.js";
import { callReceptionistTool, createReceptionistTools } from "./tools.js";

const ist = (hhmm: string, date = "2027-01-04") => new Date(`${date}T${hhmm}:00+05:30`);
const NOW = ist("09:00");
const now = () => NOW;

let db: Db;
let close: () => Promise<void>;
let salonIds: { serviceIds: string[]; resourceIds: string[] };

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const s = await seedDemoShop(db, { orgId: "salon", vertical: "salon" });
  await seedDemoShop(db, { orgId: "garage", vertical: "garage" });
  if (!s.created) throw new Error("seed");
  salonIds = s;
});
afterEach(async () => close());

const priya = () => createReceptionistTools(db, { orgId: "salon", phone: "9876543210", channel: "whatsapp" }, { now });
const rahul = () => createReceptionistTools(db, { orgId: "salon", phone: "9811111111", channel: "whatsapp" }, { now });

async function holdAndConfirm(tools: ReturnType<typeof priya>, startsAt = ist("10:00").toISOString()) {
  const held = await callReceptionistTool(tools, "hold_slot", { serviceId: salonIds.serviceIds[0], startsAt });
  if (!held.ok) throw new Error(held.message);
  const id = (held.result as { appointmentId: string }).appointmentId;
  const confirmed = await callReceptionistTool(tools, "confirm_booking", { appointmentId: id });
  return { id, confirmed };
}

describe("receptionist tool surface", () => {
  it("exposes exactly the customer allowlist", () => {
    expect(Object.keys(priya()).sort()).toEqual(
      ["cancel_my_booking", "confirm_booking", "find_slots", "get_shop_info", "handoff_to_human", "hold_slot", "my_bookings"].sort(),
    );
  });

  it("rejects injected tenant or identity arguments", async () => {
    const r1 = await callReceptionistTool(priya(), "my_bookings", { phone: "9811111111" });
    const r2 = await callReceptionistTool(priya(), "find_slots", {
      serviceId: salonIds.serviceIds[0],
      date: "2027-01-04",
      orgId: "garage",
    });
    const r3 = await callReceptionistTool(priya(), "list_customers", {});
    expect(r1).toMatchObject({ ok: false, code: "invalid_input" });
    expect(r2).toMatchObject({ ok: false, code: "invalid_input" });
    expect(r3).toMatchObject({ ok: false, code: "unknown_tool" });
  });
});

describe("booking over chat", () => {
  it("answers shop questions and finds evening slots", async () => {
    const info = await callReceptionistTool(priya(), "get_shop_info", {});
    expect(info).toMatchObject({ ok: true, result: { name: "Glamour Studio", needsVehicle: false } });
    const slots = await callReceptionistTool(priya(), "find_slots", {
      serviceId: salonIds.serviceIds[0],
      date: "2027-01-04",
      after: "17:00",
    });
    expect(slots.ok && (slots.result as { slots: Array<{ label: string }> }).slots[0]?.label).toMatch(/5:00\s?pm/i);
  });

  it("holds, confirms and lists the customer's own booking (phone from the session)", async () => {
    const { confirmed } = await holdAndConfirm(priya());
    expect(confirmed).toMatchObject({ ok: true, result: { status: "confirmed" } });
    const mine = await callReceptionistTool(priya(), "my_bookings", {});
    expect(mine.ok && (mine.result as { bookings: unknown[] }).bookings).toHaveLength(1);
  });

  it("never lets one customer see, confirm or cancel another customer's booking", async () => {
    const { id } = await holdAndConfirm(priya());
    expect(await callReceptionistTool(rahul(), "my_bookings", {})).toMatchObject({ ok: true, result: { bookings: [] } });
    expect(await callReceptionistTool(rahul(), "cancel_my_booking", { appointmentId: id })).toMatchObject({
      ok: false,
      code: "not_found",
    });
    expect(await callReceptionistTool(rahul(), "confirm_booking", { appointmentId: id })).toMatchObject({
      ok: false,
      code: "not_found",
    });
  });

  it("never crosses shops even for the same phone number", async () => {
    const { id } = await holdAndConfirm(priya());
    const sameNumberAtGarage = createReceptionistTools(
      db,
      { orgId: "garage", phone: "9876543210", channel: "whatsapp" },
      { now },
    );
    expect(await callReceptionistTool(sameNumberAtGarage, "cancel_my_booking", { appointmentId: id })).toMatchObject({
      ok: false,
      code: "not_found",
    });
    expect(await callReceptionistTool(sameNumberAtGarage, "find_slots", { serviceId: salonIds.serviceIds[0], date: "2027-01-04" })).toMatchObject({
      ok: false,
      code: "not_found",
    });
  });

  it("enforces the cancellation cutoff for customers", async () => {
    const { id } = await holdAndConfirm(priya()); // 10:00, now 09:00, cutoff 120 min
    expect(await callReceptionistTool(priya(), "cancel_my_booking", { appointmentId: id })).toMatchObject({
      ok: false,
      code: "cancel_cutoff_passed",
    });
    const later = await holdAndConfirm(priya(), ist("15:00").toISOString());
    expect(await callReceptionistTool(priya(), "cancel_my_booking", { appointmentId: later.id })).toMatchObject({
      ok: true,
      result: { status: "cancelled" },
    });
  });

  it("requires a vehicle at garages", async () => {
    const garage = createReceptionistTools(db, { orgId: "garage", phone: "9876543210", channel: "whatsapp" }, { now });
    const info = await callReceptionistTool(garage, "get_shop_info", {});
    const svc = (info.ok && (info.result as { services: Array<{ id: string }> }).services[0]!.id) as string;
    const noCar = await callReceptionistTool(garage, "hold_slot", { serviceId: svc, startsAt: ist("12:00").toISOString() });
    expect(noCar).toMatchObject({ ok: false, code: "invalid_input" });
    const withCar = await callReceptionistTool(garage, "hold_slot", {
      serviceId: svc,
      startsAt: ist("12:00").toISOString(),
      vehicle: { regNumber: "MH 14 XY 4321", model: "Creta" },
    });
    expect(withCar).toMatchObject({ ok: true, result: { status: "held" } });
  });
});
