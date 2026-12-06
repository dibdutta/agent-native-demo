/**
 * Shared helpers for owner/staff actions (files under actions/_lib are not
 * registered as actions).
 */
import { type ActionRunContext, fail } from "@agent-native/core/action";

import type { Actor } from "../../server/domain/booking.js";
import { BookingError } from "../../server/domain/errors.js";

export interface OwnerContext {
  userEmail: string;
  orgId: string;
  actor: Actor;
}

/** Signed-in user (no shop required). */
export function requireUser(ctx: ActionRunContext | undefined) {
  const userEmail = ctx?.userEmail ?? fail("Sign in first.", { errorCode: "unauthenticated", statusCode: 401 });
  return { userEmail, actor: actorFor(ctx, userEmail), orgId: ctx?.orgId ?? null };
}

/** Signed-in user with an active org (= their shop). */
export function requireOwner(ctx: ActionRunContext | undefined): OwnerContext {
  const { userEmail, actor, orgId } = requireUser(ctx);
  if (!orgId) {
    fail("Set up your shop first (setup-shop).", { errorCode: "setup_required", statusCode: 409 });
  }
  return { userEmail, orgId, actor };
}

function actorFor(ctx: ActionRunContext | undefined, userEmail: string): Actor {
  return ctx?.caller === "tool" || ctx?.caller === "mcp" || ctx?.caller === "a2a"
    ? { type: "agent", ref: userEmail }
    : { type: "user", ref: userEmail };
}

/** Run domain code; domain errors become caller-readable action failures. */
export async function domain<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof BookingError) {
      fail(err.message, {
        errorCode: err.code,
        statusCode: err.statusCode,
        ...(err.details ? { details: err.details } : {}),
      });
    }
    throw err;
  }
}

