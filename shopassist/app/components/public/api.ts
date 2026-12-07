import { appPath } from "@agent-native/core/client/api-path";

import type { PublicShopView } from "../../../server/domain/public";

export type PublicShop = PublicShopView;
export type PublicService = PublicShop["services"][number];
export type Slot = { startsAt: string; label: string };
export type BookingSummary = {
  reference: string;
  status: string;
  service: string;
  with: string;
  when: string;
  startsAt: string;
};

export class PublicApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly field?: string,
  ) {
    super(message);
  }
}

/** Call the anonymous customer API for one shop. Errors carry the server's customer-facing message. */
export async function publicApi<T>(
  slug: string,
  path: string,
  init?: { method?: "GET" | "POST"; body?: unknown; token?: string | null },
) {
  const headers: Record<string, string> = {};
  const request: RequestInit = { method: init?.method ?? "GET", credentials: "omit", headers };
  if (init?.body !== undefined) {
    headers["content-type"] = "application/json";
    request.body = JSON.stringify(init.body);
  }
  if (init?.token) headers.authorization = `Bearer ${init.token}`;
  const res = await fetch(appPath(`/api/public/shops/${encodeURIComponent(slug)}${path}`), request);
  const data = (await res.json().catch(() => null)) as
    | (T & { message?: string; data?: { field?: string } })
    | null;
  if (!res.ok) {
    const message =
      res.status === 429
        ? "Too many requests. Please wait a few minutes and try again."
        : res.status >= 500 || !data?.message
          ? "Something went wrong. Please try again."
          : data.message;
    throw new PublicApiError(message, res.status, data?.data?.field);
  }
  return data as T;
}

/** Safe outbound link for a public contact, or null. */
export function contactHref(kind: string, value: string): string | null {
  switch (kind) {
    case "phone":
      return `tel:${value.replace(/[^\d+]/g, "")}`;
    case "whatsapp":
      return `https://wa.me/${value.replace(/\D/g, "")}`;
    case "email":
      return `mailto:${value}`;
    case "website":
      return /^https?:\/\//i.test(value) ? value : null;
    case "instagram":
      return `https://instagram.com/${value.replace(/^@/, "")}`;
    default:
      return null;
  }
}

// ---------------------------------------------------------------- private link

/**
 * The customer's private "my bookings" link is /b/<slug>#k=<token>. The token
 * lives in the URL fragment (never sent to servers or logs) and is kept in this
 * browser's localStorage per shop.
 */
const tokenKey = (slug: string) => `shopassist-access:${slug}`;

export function getAccessToken(slug: string): string | null {
  try {
    return localStorage.getItem(tokenKey(slug));
  } catch {
    return null;
  }
}

export function setAccessToken(slug: string, token: string | null) {
  try {
    if (token) localStorage.setItem(tokenKey(slug), token);
    else localStorage.removeItem(tokenKey(slug));
  } catch {
    /* private mode: the link still works when opened again */
  }
  window.dispatchEvent(new CustomEvent("shopassist-access", { detail: slug }));
}

/** Move a token from the URL fragment into storage and clean the address bar. */
export function captureTokenFromUrl(slug: string) {
  const m = /(?:^#|&)k=([A-Za-z0-9_-]{40,64})/.exec(window.location.hash);
  if (!m?.[1]) return;
  setAccessToken(slug, m[1]);
  history.replaceState(history.state, "", window.location.pathname + window.location.search);
}

export function privateLink(slug: string, token: string) {
  return `${window.location.origin}${appPath(`/b/${slug}`)}#k=${token}`;
}

export type MyBooking = {
  id: string;
  reference: string;
  status: string;
  service: string;
  with: string;
  vehicle: string | null;
  when: string;
  startsAt: string;
  canCancel: boolean;
};
export type MyBookings = {
  customer: { name: string | null; phone: string };
  cancelCutoffHours: number;
  upcoming: MyBooking[];
  past: MyBooking[];
};
