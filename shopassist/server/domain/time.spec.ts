import { describe, expect, it } from "vitest";

import { addDays, dateRange, weekdayOf, zonedDate, zonedTimeToUtc } from "./time.js";

describe("time helpers", () => {
  it("converts IST wall-clock time to UTC", () => {
    expect(zonedTimeToUtc("2027-01-04", "10:00", "Asia/Kolkata").toISOString()).toBe(
      "2027-01-04T04:30:00.000Z",
    );
    expect(zonedTimeToUtc("2027-01-04", "24:00", "Asia/Kolkata").toISOString()).toBe(
      "2027-01-04T18:30:00.000Z",
    );
  });

  it("handles DST zones (London spring-forward 2027-03-28)", () => {
    expect(zonedTimeToUtc("2027-03-27", "12:00", "Europe/London").toISOString()).toBe(
      "2027-03-27T12:00:00.000Z",
    );
    expect(zonedTimeToUtc("2027-03-28", "12:00", "Europe/London").toISOString()).toBe(
      "2027-03-28T11:00:00.000Z",
    );
  });

  it("computes local dates and weekdays", () => {
    expect(zonedDate(new Date("2027-01-04T19:00:00Z"), "Asia/Kolkata")).toBe("2027-01-05");
    expect(weekdayOf("2027-01-04")).toBe(1); // Monday
    expect(addDays("2027-01-31", 1)).toBe("2027-02-01");
    expect(dateRange("2027-01-04", "2027-01-06")).toEqual(["2027-01-04", "2027-01-05", "2027-01-06"]);
  });

  it("rejects bad input", () => {
    expect(() => zonedTimeToUtc("2027-1-4", "10:00", "Asia/Kolkata")).toThrow();
    expect(() => zonedTimeToUtc("2027-01-04", "25:00", "Asia/Kolkata")).toThrow();
    expect(() => dateRange("2027-01-01", "2027-06-01")).toThrow();
  });
});
