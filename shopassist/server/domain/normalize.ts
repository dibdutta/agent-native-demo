import { BookingError } from "./errors.js";

/**
 * Normalise a phone number to E.164. Bare 10-digit Indian mobiles (6–9…),
 * 0-prefixed and 91-prefixed forms become +91…; other countries must be
 * given with a leading "+".
 */
export function normalizePhone(input: string): string {
  const raw = input.trim();
  const digits = raw.replace(/[^\d]/g, "");
  let e164: string;
  if (raw.startsWith("+")) e164 = `+${digits}`;
  else if (/^[6-9]\d{9}$/.test(digits)) e164 = `+91${digits}`;
  else if (/^0[6-9]\d{9}$/.test(digits)) e164 = `+91${digits.slice(1)}`;
  else if (/^91[6-9]\d{9}$/.test(digits)) e164 = `+${digits}`;
  else throw new BookingError("invalid_input", "Enter a valid mobile number", { field: "phone" });
  if (!/^\+[1-9]\d{7,14}$/.test(e164)) {
    throw new BookingError("invalid_input", "Enter a valid mobile number", { field: "phone" });
  }
  return e164;
}

/**
 * Normalise an Indian vehicle registration number: "mh 12 ab-1234" → "MH12AB1234".
 * Accepts the standard state series and the BH (Bharat) series.
 */
export function normalizeRegNumber(input: string): string {
  const reg = input.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const standard = /^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{1,4}$/;
  const bharat = /^\d{2}BH\d{4}[A-Z]{1,2}$/;
  if (reg.length < 6 || reg.length > 11 || !(standard.test(reg) || bharat.test(reg))) {
    throw new BookingError("invalid_input", "Enter a valid vehicle registration number", {
      field: "regNumber",
    });
  }
  return reg;
}

export type ContactKind = "phone" | "whatsapp" | "email" | "website" | "instagram";

const invalidContact = (kind: ContactKind, message: string) =>
  new BookingError("invalid_input", message, { field: "contacts", kind });

/**
 * Validate and normalise a public shop contact.
 * - whatsapp: a mobile number → E.164 (+91…)
 * - phone: a mobile (→ E.164) or an Indian landline with STD code, kept as typed
 * - email: lower-cased address
 * - website: http(s) URL; "https://" is added when missing
 * - instagram: handle or profile URL → "@handle"
 */
export function normalizeContact(kind: ContactKind, input: string): string {
  const raw = input.trim();
  switch (kind) {
    case "whatsapp":
      try {
        return normalizePhone(raw);
      } catch {
        throw invalidContact(kind, "Enter a valid WhatsApp mobile number");
      }
    case "phone": {
      try {
        return normalizePhone(raw);
      } catch {
        const digits = raw.replace(/[^\d]/g, "");
        if (/^[\d\s()+-]+$/.test(raw) && /^0?[1-9]\d{9}$/.test(digits)) return raw.replace(/\s+/g, " ");
        throw invalidContact(kind, "Enter a valid phone number (mobile, or landline with STD code)");
      }
    }
    case "email": {
      const email = raw.toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(email) || email.length > 200) {
        throw invalidContact(kind, "Enter a valid email address");
      }
      return email;
    }
    case "website": {
      const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
      try {
        const url = new URL(withScheme);
        if (!["http:", "https:"].includes(url.protocol) || !url.hostname.includes(".")) throw new Error();
        return url.toString();
      } catch {
        throw invalidContact(kind, "Enter a valid website, e.g. sharmaauto.in");
      }
    }
    case "instagram": {
      const handle = raw
        .replace(/^https?:\/\/(www\.)?instagram\.com\//i, "")
        .replace(/[/?#].*$/, "")
        .replace(/^@/, "");
      if (!/^[A-Za-z0-9._]{1,30}$/.test(handle)) {
        throw invalidContact(kind, "Enter an Instagram handle, e.g. @sharmaautoworks");
      }
      return `@${handle}`;
    }
  }
}

/** Indian PIN code: 6 digits, not starting with 0. */
export function normalizePincode(input: string): string {
  const pin = input.replace(/\s+/g, "");
  if (!/^[1-9]\d{5}$/.test(pin)) {
    throw new BookingError("invalid_input", "PIN code must be 6 digits", { field: "pincode" });
  }
  return pin;
}

/** A shareable map link (Google Maps or any https URL). */
export function normalizeMapUrl(input: string): string {
  try {
    const url = new URL(input.trim());
    if (url.protocol !== "https:") throw new Error();
    return url.toString();
  } catch {
    throw new BookingError("invalid_input", "Map link must be an https:// link, e.g. from Google Maps → Share", {
      field: "mapUrl",
    });
  }
}
