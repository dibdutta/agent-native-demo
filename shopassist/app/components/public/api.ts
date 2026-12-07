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
export async function publicApi<T>(slug: string, path: string, init?: { method?: "GET" | "POST"; body?: unknown }) {
  const request: RequestInit = { method: init?.method ?? "GET", credentials: "omit" };
  if (init?.body !== undefined) {
    request.headers = { "content-type": "application/json" };
    request.body = JSON.stringify(init.body);
  }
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
