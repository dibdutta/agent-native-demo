/**
 * Pure slot computation. No database, no framework: easy to test and reuse
 * from actions, public routes and the WhatsApp assistant.
 *
 * Rules:
 * - The service itself (start → start + duration) must fit inside a weekly
 *   opening window of the resource.
 * - The blocked period (service + buffers) must not overlap any busy interval
 *   (existing bookings incl. their buffers, closures/leave).
 * - Starts are aligned to the slot interval from the window start.
 * - Respect minimum notice and maximum advance window relative to `now`.
 */
import { MINUTE, dateRange, weekdayOf, zonedTimeToUtc } from "./time.js";

export interface Interval {
  start: Date;
  end: Date;
}

export interface WeeklyRule {
  weekday: number;
  startTime: string;
  endTime: string;
}

export interface ResourceAvailabilityInput {
  id: string;
  /** Effective weekly rules (resource-specific if any, else location hours). */
  rules: WeeklyRule[];
  /** Busy intervals for this resource: bookings (with buffers) + closures. */
  busy: Interval[];
}

export interface SlotQuery {
  timeZone: string;
  /** Local calendar dates, inclusive. */
  fromDate: string;
  toDate: string;
  durationMin: number;
  bufferBeforeMin: number;
  bufferAfterMin: number;
  slotIntervalMin: number;
  minNoticeMin: number;
  maxAdvanceDays: number;
  now: Date;
}

export interface Slot {
  startsAt: Date;
  endsAt: Date;
  /** Resources free for this slot (any of them can take the booking). */
  resourceIds: string[];
}

export function overlaps(a: Interval, b: Interval): boolean {
  return a.start < b.end && b.start < a.end;
}

export function blockFor(
  startsAt: Date,
  durationMin: number,
  bufferBeforeMin: number,
  bufferAfterMin: number,
): { startsAt: Date; endsAt: Date; block: Interval } {
  const endsAt = new Date(startsAt.getTime() + durationMin * MINUTE);
  return {
    startsAt,
    endsAt,
    block: {
      start: new Date(startsAt.getTime() - bufferBeforeMin * MINUTE),
      end: new Date(endsAt.getTime() + bufferAfterMin * MINUTE),
    },
  };
}

export function computeSlots(query: SlotQuery, resources: ResourceAvailabilityInput[]): Slot[] {
  const earliest = query.now.getTime() + query.minNoticeMin * MINUTE;
  const latest = query.now.getTime() + query.maxAdvanceDays * 24 * 60 * MINUTE;
  const step = query.slotIntervalMin * MINUTE;
  const byStart = new Map<number, Slot>();

  for (const date of dateRange(query.fromDate, query.toDate)) {
    const weekday = weekdayOf(date);
    for (const resource of resources) {
      for (const rule of resource.rules) {
        if (rule.weekday !== weekday) continue;
        const windowStart = zonedTimeToUtc(date, rule.startTime, query.timeZone).getTime();
        const windowEnd = zonedTimeToUtc(date, rule.endTime, query.timeZone).getTime();

        for (let t = windowStart; t + query.durationMin * MINUTE <= windowEnd; t += step) {
          if (t < earliest || t > latest) continue;
          const { startsAt, endsAt, block } = blockFor(
            new Date(t),
            query.durationMin,
            query.bufferBeforeMin,
            query.bufferAfterMin,
          );
          if (resource.busy.some((b) => overlaps(block, b))) continue;
          const existing = byStart.get(t);
          if (existing) {
            if (!existing.resourceIds.includes(resource.id)) existing.resourceIds.push(resource.id);
          } else {
            byStart.set(t, { startsAt, endsAt, resourceIds: [resource.id] });
          }
        }
      }
    }
  }

  return [...byStart.values()].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
}
