import { afterEach, beforeEach, describe, expect, it } from "vitest";

import * as schema from "../db/schema.js";
import { callReceptionistTool, createReceptionistTools } from "../receptionist/tools.js";
import { createTestDb } from "../test/test-db.js";
import type { Db } from "./booking.js";
import {
  cancelMyBooking,
  listMyBookings,
  maskPhone,
  resolveCustomerToken,
  revokeCustomerTokens,
} from "./customer-access.js";
import { seedDemoShop } from "./demo-seed.js";
import { bookPublic, findPublicSlots } from "./public.js";

const ist = (hhmm: string, date = "2027-01-04") => new Date(`${date}T${hhmm}:00+05:30`); // Monday
const NOW = ist("08:00");
const DAY = 24 * 60 * 60 * 1000;

let db: Db;
let close: () => Promise<void>;
let serviceId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const s = await seedDemoShop(db, { orgId: "salon", vertical: "salon" });
  await seedDemoShop(db, { orgId: "garage", vertical: "garage" });
  if (!s.created) throw new Error("seed");
  serviceId = s.serviceIds[0]!;
});
afterEach(async () => close());

async function book(phone: string, name: string, index: number) {
  const { slots } = await findPublicSlots(db, "salon", { serviceId, date: "2027-01-06" }, NOW); // salon is closed on Tuesdays
  return bookPublic(db, "salon", { serviceId, startsAt: slots[index]!.startsAt, name, phone }, NOW);
}

describe("private booking links", () => {
  it("show each customer only their own bookings, at this shop only", async () => {
    const priya = await book("9876543210", "Priya", 0);
    await book("9876543210", "Priya", 4);
    const rahul = await book("9811111111", "Rahul", 8);

    const priyaWho = await resolveCustomerToken(db, "salon", priya.accessToken, NOW);
    expect(priyaWho).toMatchObject({ name: "Priya", phoneE164: "+919876543210" });
    const mine = await listMyBookings(db, priyaWho!, NOW);
    expect(mine.upcoming).toHaveLength(2);
    expect(mine.upcoming.map((b) => b.reference)).not.toContain(rahul.booking.reference);
    expect(mine.customer.phone).toBe("+91 98•••••210");
    expect(JSON.stringify(mine)).not.toContain("Rahul");

    // A salon link is worthless at the garage, and junk never resolves.
    expect(await resolveCustomerToken(db, "garage", priya.accessToken, NOW)).toBeNull();
    expect(await resolveCustomerToken(db, "salon", "x".repeat(43), NOW)).toBeNull();
    expect(await resolveCustomerToken(db, "salon", undefined, NOW)).toBeNull();
  });

  it("let a customer cancel their own booking but not someone else's", async () => {
    const priya = await book("9876543210", "Priya", 0);
    const rahul = await book("9811111111", "Rahul", 8);
    const priyaWho = (await resolveCustomerToken(db, "salon", priya.accessToken, NOW))!;
    const rahulWho = (await resolveCustomerToken(db, "salon", rahul.accessToken, NOW))!;
    const rahulBooking = (await listMyBookings(db, rahulWho, NOW)).upcoming[0]!;

    await expect(cancelMyBooking(db, priyaWho, rahulBooking.id, NOW)).rejects.toMatchObject({ code: "not_found" });
    const own = (await listMyBookings(db, priyaWho, NOW)).upcoming[0]!;
    expect(own.canCancel).toBe(true);
    await cancelMyBooking(db, priyaWho, own.id, NOW);
    const after = await listMyBookings(db, priyaWho, NOW);
    expect(after.upcoming).toHaveLength(0);
    expect(after.past[0]).toMatchObject({ status: "cancelled", canCancel: false });
  });

  it("respect the cancellation cutoff, expiry and revocation", async () => {
    const priya = await book("9876543210", "Priya", 0);
    const who = (await resolveCustomerToken(db, "salon", priya.accessToken, NOW))!;
    const lateNow = new Date(new Date(priya.booking.startsAt).getTime() - 30 * 60_000); // cutoff is 2 h
    expect((await listMyBookings(db, who, lateNow)).upcoming[0]?.canCancel).toBe(false);
    const id = (await listMyBookings(db, who, NOW)).upcoming[0]!.id;
    await expect(cancelMyBooking(db, who, id, lateNow)).rejects.toMatchObject({ code: "cancel_cutoff_passed" });

    expect(await resolveCustomerToken(db, "salon", priya.accessToken, new Date(NOW.getTime() + 181 * DAY))).toBeNull();
    await revokeCustomerTokens(db, "salon", who.customerId, NOW);
    expect(await resolveCustomerToken(db, "salon", priya.accessToken, NOW)).toBeNull();
  });

  it("store only a hash of the token", async () => {
    const { accessToken } = await book("9876543210", "Priya", 0);
    const rows = await db.select().from(schema.customerAccess);
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(accessToken);
  });

  it("masks phone numbers", () => {
    expect(maskPhone("+919820011223")).toBe("+91 98•••••223");
  });
});

describe("chat tools with a verified web session", () => {
  it("include my bookings and cancel, scoped to that customer", async () => {
    await book("9876543210", "Priya", 0);
    await book("9811111111", "Rahul", 8);
    const tools = createReceptionistTools(
      db,
      { orgId: "salon", phone: "9876543210", channel: "web", verified: true },
      { now: () => NOW },
    );
    expect(Object.keys(tools)).toContain("my_bookings");
    const res = await callReceptionistTool(tools, "my_bookings", {});
    expect(res).toMatchObject({ ok: true });
    const bookings = (res as { result: { bookings: unknown[] } }).result.bookings;
    expect(bookings).toHaveLength(1);
  });
});
