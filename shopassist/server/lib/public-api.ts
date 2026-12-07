/**
 * Helpers for the anonymous customer API under /api/public/shops/<slug>/*.
 *
 * These routes are listed in `publicPaths` (server/plugins/auth.ts), so the
 * auth gate lets signed-out visitors through. Each handler therefore:
 * - resolves the shop from the URL slug only (never from the body),
 * - returns customer-safe data from server/domain/public.ts,
 * - is rate-limited per client IP,
 * - answers domain errors with their message and never leaks stack traces.
 */
import { type H3Event, HTTPError, getHeader, getRequestIP, getRouterParam, setResponseHeader } from "h3";

import { getDb } from "../db/index.js";
import { BookingError } from "../domain/errors.js";
import { findPublicShop } from "../domain/public.js";

export async function loadPublicShop(event: H3Event) {
  setResponseHeader(event, "Cache-Control", "no-store");
  const slug = (getRouterParam(event, "slug") ?? "").toLowerCase();
  const shop = await findPublicShop(getDb(), slug);
  if (!shop) throw new HTTPError({ status: 404, message: "Shop not found" });
  return shop;
}

/**
 * The customer's private booking link token, sent as "Authorization: Bearer …"
 * (never in the URL, so it stays out of server and proxy logs).
 */
export function customerTokenFrom(event: H3Event) {
  const m = /^Bearer\s+([A-Za-z0-9_-]{20,100})$/.exec(getHeader(event, "authorization") ?? "");
  return m?.[1] ?? null;
}

// ---------------------------------------------------------------- rate limit
// In-memory, per server instance: enough for a demo / single instance.
// Production (several instances) should move this to a shared store.

const buckets = new Map<string, number[]>();

export function rateLimit(event: H3Event, bucket: string, max: number, windowMs: number) {
  const ip = getRequestIP(event, { xForwardedFor: true }) ?? "unknown";
  const key = `${bucket}:${ip}`;
  const now = Date.now();
  const hits = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (hits.length >= max) {
    setResponseHeader(event, "Retry-After", String(Math.ceil((windowMs - (now - hits[0]!)) / 1000)));
    throw new HTTPError({ status: 429, message: "Too many requests. Please wait a few minutes and try again." });
  }
  hits.push(now);
  buckets.set(key, hits);
  if (buckets.size > 10_000) {
    for (const [k, v] of buckets) if (!v.some((t) => now - t < windowMs)) buckets.delete(k);
  }
}

// ---------------------------------------------------------------- errors

const STATUS: Record<string, number> = {
  not_found: 404,
  invalid_input: 400,
  slot_unavailable: 409,
  invalid_transition: 409,
  cancel_cutoff_passed: 409,
  hold_expired: 409,
};

/** Run domain work; BookingErrors become 4xx JSON with the customer-facing message. */
export async function publicDomain<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof BookingError) {
      throw new HTTPError({
        status: STATUS[err.code] ?? 400,
        message: err.message,
        data: { code: err.code, field: (err.details as { field?: string } | undefined)?.field },
      });
    }
    if (err instanceof HTTPError) throw err;
    console.error("[public-api]", err);
    throw new HTTPError({ status: 500, message: "Something went wrong. Please try again." });
  }
}
