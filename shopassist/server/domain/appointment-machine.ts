import { defineMachine } from "@agent-native/core/state-machine";

/**
 * Appointment lifecycle. Every status write is a compare-and-set against
 * `appointmentMachine.fromStates(event)`; zero rows updated = lost race or
 * illegal transition.
 *
 *   held ──request──► pending ──confirm──► confirmed ──complete──► completed
 *     │                  │                    │ └──mark_no_show──► no_show
 *     ├──confirm─────────┼───────────────────►┘
 *     ├──expire──► expired
 *     └──cancel (also from pending/confirmed)──► cancelled
 */
export const appointmentMachine = defineMachine({
  id: "appointment",
  states: ["held", "pending", "confirmed", "completed", "cancelled", "no_show", "expired"],
  initial: "held",
  terminal: ["completed", "cancelled", "no_show", "expired"],
  transitions: {
    request: { from: ["held"], to: "pending" },
    confirm: { from: ["held", "pending"], to: "confirmed" },
    expire: { from: ["held"], to: "expired" },
    cancel: { from: ["held", "pending", "confirmed"], to: "cancelled" },
    complete: { from: ["confirmed"], to: "completed" },
    mark_no_show: { from: ["confirmed"], to: "no_show" },
  },
});

export type AppointmentStatus = (typeof appointmentMachine.states)[number];
export type AppointmentEvent = (typeof appointmentMachine.events)[number];

/** Statuses that block a resource (held only while the hold is unexpired). */
export const BLOCKING_STATUSES = ["pending", "confirmed"] as const;
