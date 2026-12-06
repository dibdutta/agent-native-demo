/** Domain errors; actions/routes map `code` to fail({ errorCode, statusCode }). */
export type BookingErrorCode =
  | "not_found"
  | "invalid_input"
  | "slot_unavailable"
  | "invalid_transition"
  | "cancel_cutoff_passed"
  | "hold_expired";

const STATUS: Record<BookingErrorCode, number> = {
  not_found: 404,
  invalid_input: 400,
  slot_unavailable: 409,
  invalid_transition: 409,
  cancel_cutoff_passed: 409,
  hold_expired: 409,
};

export class BookingError extends Error {
  readonly statusCode: number;
  constructor(
    readonly code: BookingErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "BookingError";
    this.statusCode = STATUS[code];
  }
}
