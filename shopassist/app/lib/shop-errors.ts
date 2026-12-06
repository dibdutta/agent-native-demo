import { actionErrorMessage } from "@agent-native/core/client/hooks";

/**
 * Error codes raised by ShopAssist domain code (server/domain/errors.ts and
 * actions/_lib/owner.ts). Their messages are written for shop owners, so the
 * shop screens show them as-is. Anything else (framework, schema, network)
 * goes through the framework's translated catalogue.
 */
const SHOP_ERROR_CODES = new Set([
  "invalid_input",
  "not_found",
  "slot_unavailable",
  "invalid_transition",
  "cancel_cutoff_passed",
  "hold_expired",
  "setup_required",
  "already_set_up",
]);

type ErrorFields = { errorCode?: unknown; actionMessage?: unknown; cause?: unknown };

export function shopErrorMessage(error: unknown, fallback: string): string {
  // The hooks wrap the fetch error in an ActionError, which replaces
  // actionMessage with a generic catalogue text; the server's own text stays
  // on the original error (`cause`).
  const outer = (error ?? {}) as ErrorFields;
  const inner = (outer.cause && typeof outer.cause === "object" ? outer.cause : {}) as ErrorFields;
  for (const e of [inner, outer]) {
    if (
      typeof e.errorCode === "string" &&
      SHOP_ERROR_CODES.has(e.errorCode) &&
      typeof e.actionMessage === "string" &&
      e.actionMessage.trim()
    ) {
      return e.actionMessage;
    }
  }
  return actionErrorMessage(error, fallback) ?? fallback;
}
