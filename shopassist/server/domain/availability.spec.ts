import { describe, expect, it } from "vitest";

import { type SlotQuery, computeSlots } from "./availability.js";

const MON = 1;
const base: SlotQuery = {
  timeZone: "Asia/Kolkata",
  fromDate: "2027-01-04", // Monday
  toDate: "2027-01-04",
  durationMin: 30,
  bufferBeforeMin: 0,
  bufferAfterMin: 0,
  slotIntervalMin: 30,
  minNoticeMin: 0,
  maxAdvanceDays: 30,
  now: new Date("2027-01-01T00:00:00Z"),
};
const ist = (hhmm: string) => new Date(`2027-01-04T${hhmm}:00+05:30`);
const times = (slots: ReturnType<typeof computeSlots>) =>
  slots.map((s) =>
    s.startsAt.toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" }),
  );
const rules = [{ weekday: MON, startTime: "10:00", endTime: "12:00" }];

describe("computeSlots", () => {
  it("offers aligned slots that fit inside opening hours", () => {
    const slots = computeSlots(base, [{ id: "r1", rules, busy: [] }]);
    expect(times(slots)).toEqual(["10:00", "10:30", "11:00", "11:30"]);
  });

  it("is closed on days without rules", () => {
    expect(computeSlots({ ...base, fromDate: "2027-01-05", toDate: "2027-01-05" }, [{ id: "r1", rules, busy: [] }])).toEqual([]);
  });

  it("skips busy time, including the new booking's buffer", () => {
    const busy = [{ start: ist("11:00"), end: ist("11:30") }];
    expect(times(computeSlots(base, [{ id: "r1", rules, busy }]))).toEqual(["10:00", "10:30", "11:30"]);
    // 15-min cleanup after the service: 10:30 would block until 11:15 → clash.
    expect(times(computeSlots({ ...base, bufferAfterMin: 15 }, [{ id: "r1", rules, busy }]))).toEqual([
      "10:00",
      "11:30",
    ]);
  });

  it("respects minimum notice and max advance", () => {
    const now = ist("10:20");
    expect(times(computeSlots({ ...base, now, minNoticeMin: 30 }, [{ id: "r1", rules, busy: [] }]))).toEqual([
      "11:00",
      "11:30",
    ]);
    const farAway = { ...base, now: new Date("2026-12-01T00:00:00Z"), maxAdvanceDays: 7 };
    expect(computeSlots(farAway, [{ id: "r1", rules, busy: [] }])).toEqual([]);
  });

  it("merges resources so a slot lists every free stylist/bay", () => {
    const busy = [{ start: ist("10:00"), end: ist("10:30") }];
    const slots = computeSlots(base, [
      { id: "riya", rules, busy },
      { id: "arjun", rules, busy: [] },
    ]);
    expect(slots[0]?.resourceIds).toEqual(["arjun"]);
    expect(slots[1]?.resourceIds.sort()).toEqual(["arjun", "riya"]);
  });

  it("supports split shifts", () => {
    const split = [
      { weekday: MON, startTime: "10:00", endTime: "11:00" },
      { weekday: MON, startTime: "14:00", endTime: "15:00" },
    ];
    expect(times(computeSlots(base, [{ id: "r1", rules: split, busy: [] }]))).toEqual([
      "10:00",
      "10:30",
      "14:00",
      "14:30",
    ]);
  });
});
