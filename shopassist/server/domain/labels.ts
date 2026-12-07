/** Customer-facing date/time labels in a shop's time zone (en-IN). */
export function timeLabel(d: Date, timeZone: string) {
  return d.toLocaleTimeString("en-IN", { timeZone, hour: "numeric", minute: "2-digit", hour12: true });
}
export function dateLabel(d: Date, timeZone: string) {
  return d.toLocaleDateString("en-IN", { timeZone, weekday: "short", day: "numeric", month: "short" });
}
