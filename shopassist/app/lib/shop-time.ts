/** Shop-local date/time helpers for the admin UI (shares the server's pure tz code). */
import { addDays, zonedDate, zonedTimeToUtc } from "../../server/domain/time";

export { addDays };

export function todayIn(timeZone: string): string {
  return zonedDate(new Date(), timeZone);
}

/** [from, to) of one shop-local day as ISO instants. */
export function dayRange(date: string, timeZone: string) {
  return {
    from: zonedTimeToUtc(date, "00:00", timeZone).toISOString(),
    to: zonedTimeToUtc(addDays(date, 1), "00:00", timeZone).toISOString(),
  };
}

export function localToIso(date: string, time: string, timeZone: string): string {
  return zonedTimeToUtc(date, time, timeZone).toISOString();
}

export function formatTime(iso: string, timeZone: string): string {
  return new Date(iso).toLocaleTimeString("en-IN", { timeZone, hour: "numeric", minute: "2-digit" });
}

export function formatDay(date: string): string {
  const [y = 2000, m = 1, d = 1] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-IN", {
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "short",
  });
}

export function formatDateTime(iso: string, timeZone: string): string {
  return new Date(iso).toLocaleString("en-IN", {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
