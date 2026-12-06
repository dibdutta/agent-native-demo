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
