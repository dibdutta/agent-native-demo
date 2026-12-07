/**
 * ShopAssist domain schema.
 *
 * Tenancy: every table carries `org_id` (a Better Auth organization = one shop).
 * App actions filter by the active org; public/WhatsApp paths resolve the org
 * from routing data (shop slug / shop code / phone-number id), never from the LLM.
 *
 * Keep this file in sync with server/db/migrations.ts (the SQL is authoritative).
 *
 * Naming: every SQL table starts with "shop" (shops, shop_*). The framework owns
 * many generic names (resources, notifications, services, locations, …) and
 * CREATE TABLE IF NOT EXISTS would silently skip ours on a clash.
 */
import { sql } from "drizzle-orm";
import {
  boolean,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const createdAt = () => ts("created_at").notNull().default(sql`now()`);
const updatedAt = () => ts("updated_at").notNull().default(sql`now()`);

export const VERTICALS = ["salon", "garage"] as const;
export type Vertical = (typeof VERTICALS)[number];

/** One row per org: the business profile. */
export const shops = pgTable("shops", {
  id: text("id").primaryKey(),
  orgId: text("org_id").notNull().unique(),
  name: text("name").notNull(),
  /** Public booking page: /b/<slug> */
  slug: text("slug").notNull().unique(),
  /** Short code customers send on the shared WhatsApp number, e.g. "GLAM42" */
  shopCode: text("shop_code").notNull().unique(),
  vertical: text("vertical").$type<Vertical>().notNull(),
  description: text("description"),
  logoUrl: text("logo_url"),
  brandColor: text("brand_color"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const locations = pgTable("shop_locations", {
  id: text("id").primaryKey(),
  orgId: text("org_id").notNull(),
  name: text("name").notNull(),
  address: text("address"),
  city: text("city"),
  pincode: text("pincode"),
  mapUrl: text("map_url"),
  timezone: text("timezone").notNull().default("Asia/Kolkata"),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const CONTACT_KINDS = ["phone", "whatsapp", "email", "website", "instagram"] as const;

export const shopContacts = pgTable("shop_contacts", {
  id: text("id").primaryKey(),
  orgId: text("org_id").notNull(),
  locationId: text("location_id"),
  kind: text("kind").$type<(typeof CONTACT_KINDS)[number]>().notNull(),
  value: text("value").notNull(),
  label: text("label"),
  isPublic: boolean("is_public").notNull().default(true),
  createdAt: createdAt(),
});

export const services = pgTable("shop_services", {
  id: text("id").primaryKey(),
  orgId: text("org_id").notNull(),
  name: text("name").notNull(),
  description: text("description"),
  durationMin: integer("duration_min").notNull(),
  /** Price in paise (₹1 = 100). Null = "price on inspection". */
  pricePaise: integer("price_paise"),
  bufferBeforeMin: integer("buffer_before_min").notNull().default(0),
  bufferAfterMin: integer("buffer_after_min").notNull().default(0),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const RESOURCE_KINDS = ["staff", "bay"] as const;

/** A bookable thing: a stylist (salon) or a service bay (garage). Capacity 1. */
export const resources = pgTable("shop_resources", {
  id: text("id").primaryKey(),
  orgId: text("org_id").notNull(),
  locationId: text("location_id").notNull(),
  kind: text("kind").$type<(typeof RESOURCE_KINDS)[number]>().notNull(),
  name: text("name").notNull(),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const resourceServices = pgTable("shop_resource_services", {
  orgId: text("org_id").notNull(),
  resourceId: text("resource_id").notNull(),
  serviceId: text("service_id").notNull(),
});

/**
 * Weekly hours in the location's local time. resource_id NULL = location
 * opening hours; a resource with its own rules uses those instead.
 */
export const availabilityRules = pgTable("shop_availability_rules", {
  id: text("id").primaryKey(),
  orgId: text("org_id").notNull(),
  locationId: text("location_id").notNull(),
  resourceId: text("resource_id"),
  /** 0 = Sunday … 6 = Saturday */
  weekday: smallint("weekday").notNull(),
  startTime: text("start_time").notNull(), // "HH:MM"
  endTime: text("end_time").notNull(), // "HH:MM"
});

/** Closures (holidays, leave, blocked time). resource_id NULL = whole location. */
export const availabilityExceptions = pgTable("shop_availability_exceptions", {
  id: text("id").primaryKey(),
  orgId: text("org_id").notNull(),
  locationId: text("location_id").notNull(),
  resourceId: text("resource_id"),
  startsAt: ts("starts_at").notNull(),
  endsAt: ts("ends_at").notNull(),
  reason: text("reason"),
  createdAt: createdAt(),
});

export const bookingPreferences = pgTable("shop_booking_preferences", {
  orgId: text("org_id").primaryKey(),
  autoConfirm: boolean("auto_confirm").notNull().default(true),
  minNoticeMin: integer("min_notice_min").notNull().default(60),
  maxAdvanceDays: integer("max_advance_days").notNull().default(30),
  slotIntervalMin: integer("slot_interval_min").notNull().default(30),
  cancelCutoffMin: integer("cancel_cutoff_min").notNull().default(120),
  holdMinutes: integer("hold_minutes").notNull().default(5),
  reminderOffsetsMin: jsonb("reminder_offsets_min").$type<number[]>().notNull().default([1440]),
  channels: jsonb("channels").$type<Array<"email" | "whatsapp">>().notNull().default(["whatsapp", "email"]),
  updatedAt: updatedAt(),
});

/** End customers: no login; identified per shop by phone (E.164). */
export const customers = pgTable("shop_customers", {
  id: text("id").primaryKey(),
  orgId: text("org_id").notNull(),
  name: text("name"),
  phoneE164: text("phone_e164").notNull(),
  email: text("email"),
  whatsappOptInAt: ts("whatsapp_opt_in_at"),
  notes: text("notes"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const FUEL_TYPES = ["petrol", "diesel", "cng", "ev", "hybrid"] as const;

export const vehicles = pgTable("shop_vehicles", {
  id: text("id").primaryKey(),
  orgId: text("org_id").notNull(),
  customerId: text("customer_id").notNull(),
  /** Normalised, e.g. MH12AB1234 */
  regNumber: text("reg_number").notNull(),
  make: text("make"),
  model: text("model"),
  year: integer("year"),
  fuelType: text("fuel_type").$type<(typeof FUEL_TYPES)[number]>(),
  createdAt: createdAt(),
});

export const BOOKING_SOURCES = ["web", "whatsapp", "admin", "agent"] as const;
export type BookingSource = (typeof BOOKING_SOURCES)[number];

export const appointments = pgTable("shop_appointments", {
  id: text("id").primaryKey(),
  orgId: text("org_id").notNull(),
  locationId: text("location_id").notNull(),
  resourceId: text("resource_id").notNull(),
  serviceId: text("service_id").notNull(),
  customerId: text("customer_id").notNull(),
  vehicleId: text("vehicle_id"),
  /** What the customer sees. */
  startsAt: ts("starts_at").notNull(),
  endsAt: ts("ends_at").notNull(),
  /** Including service buffers: what the resource is actually blocked for. */
  blockStartsAt: ts("block_starts_at").notNull(),
  blockEndsAt: ts("block_ends_at").notNull(),
  /** See server/domain/appointment-machine.ts */
  status: text("status").notNull(),
  holdExpiresAt: ts("hold_expires_at"),
  source: text("source").$type<BookingSource>().notNull(),
  notes: text("notes"),
  /** Secret for the customer's manage/cancel link. */
  publicToken: text("public_token").notNull().unique(),
  cancelledAt: ts("cancelled_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const notifications = pgTable("shop_notifications", {
  id: text("id").primaryKey(),
  orgId: text("org_id").notNull(),
  appointmentId: text("appointment_id"),
  channel: text("channel").$type<"email" | "whatsapp">().notNull(),
  template: text("template").notNull(),
  status: text("status").$type<"queued" | "sent" | "failed" | "skipped">().notNull(),
  scheduledFor: ts("scheduled_for").notNull(),
  providerMessageId: text("provider_message_id"),
  error: text("error"),
  sentAt: ts("sent_at"),
  createdAt: createdAt(),
});

/** Private "my bookings" link for a customer; stores only the token's SHA-256. */
export const customerAccess = pgTable("shop_customer_access", {
  id: text("id").primaryKey(),
  orgId: text("org_id").notNull(),
  customerId: text("customer_id").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: createdAt(),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true, mode: "date" }),
  expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "date" }),
});

export const auditLog = pgTable("shop_audit_log", {
  id: text("id").primaryKey(),
  orgId: text("org_id").notNull(),
  actorType: text("actor_type").$type<"user" | "agent" | "customer" | "system">().notNull(),
  actorRef: text("actor_ref"),
  action: text("action").notNull(),
  entity: text("entity").notNull(),
  entityId: text("entity_id"),
  details: jsonb("details").$type<Record<string, unknown>>(),
  createdAt: createdAt(),
});
