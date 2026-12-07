/**
 * Authoritative, append-only migration list for ShopAssist domain tables.
 * Rules: never edit or renumber an applied entry; every entry has a unique
 * `name`; changes are additive (nullable or defaulted columns only).
 *
 * Shared by server/plugins/db.ts (runtime) and test helpers (PGlite in-memory).
 */
import type { MigrationEntry } from "@agent-native/core/db";

export const SHOPASSIST_MIGRATIONS: MigrationEntry[] = [
  {
    version: 1,
    name: "shopassist-core-tables",
    sql: `
CREATE TABLE IF NOT EXISTS shops (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$'),
  shop_code TEXT NOT NULL UNIQUE CHECK (shop_code ~ '^[A-Z0-9]{4,12}$'),
  vertical TEXT NOT NULL CHECK (vertical IN ('salon', 'garage')),
  description TEXT,
  logo_url TEXT,
  brand_color TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS shop_locations (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  name TEXT NOT NULL,
  address TEXT,
  city TEXT,
  pincode TEXT,
  map_url TEXT,
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sa_locations_org ON shop_locations (org_id);

CREATE TABLE IF NOT EXISTS shop_contacts (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  location_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('phone', 'whatsapp', 'email', 'website', 'instagram')),
  value TEXT NOT NULL,
  label TEXT,
  is_public BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sa_shop_contacts_org ON shop_contacts (org_id);

CREATE TABLE IF NOT EXISTS shop_services (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  duration_min INTEGER NOT NULL CHECK (duration_min BETWEEN 5 AND 1440),
  price_paise INTEGER CHECK (price_paise IS NULL OR price_paise >= 0),
  buffer_before_min INTEGER NOT NULL DEFAULT 0 CHECK (buffer_before_min BETWEEN 0 AND 240),
  buffer_after_min INTEGER NOT NULL DEFAULT 0 CHECK (buffer_after_min BETWEEN 0 AND 240),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sa_services_org ON shop_services (org_id);

CREATE TABLE IF NOT EXISTS shop_resources (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  location_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('staff', 'bay')),
  name TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sa_resources_org_location ON shop_resources (org_id, location_id);

CREATE TABLE IF NOT EXISTS shop_resource_services (
  org_id TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  service_id TEXT NOT NULL,
  PRIMARY KEY (resource_id, service_id)
);
CREATE INDEX IF NOT EXISTS idx_sa_resource_services_service ON shop_resource_services (org_id, service_id);

CREATE TABLE IF NOT EXISTS shop_availability_rules (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  location_id TEXT NOT NULL,
  resource_id TEXT,
  weekday SMALLINT NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_time TEXT NOT NULL CHECK (start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  end_time TEXT NOT NULL CHECK (end_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$|^24:00$'),
  CHECK (end_time > start_time)
);
CREATE INDEX IF NOT EXISTS idx_sa_availability_rules_org_location ON shop_availability_rules (org_id, location_id);

CREATE TABLE IF NOT EXISTS shop_availability_exceptions (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  location_id TEXT NOT NULL,
  resource_id TEXT,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS idx_sa_availability_exceptions_lookup ON shop_availability_exceptions (org_id, location_id, starts_at);

CREATE TABLE IF NOT EXISTS shop_booking_preferences (
  org_id TEXT PRIMARY KEY,
  auto_confirm BOOLEAN NOT NULL DEFAULT TRUE,
  min_notice_min INTEGER NOT NULL DEFAULT 60 CHECK (min_notice_min >= 0),
  max_advance_days INTEGER NOT NULL DEFAULT 30 CHECK (max_advance_days BETWEEN 1 AND 365),
  slot_interval_min INTEGER NOT NULL DEFAULT 30 CHECK (slot_interval_min BETWEEN 5 AND 240),
  cancel_cutoff_min INTEGER NOT NULL DEFAULT 120 CHECK (cancel_cutoff_min >= 0),
  hold_minutes INTEGER NOT NULL DEFAULT 5 CHECK (hold_minutes BETWEEN 1 AND 60),
  reminder_offsets_min JSONB NOT NULL DEFAULT '[1440]'::jsonb,
  channels JSONB NOT NULL DEFAULT '["whatsapp","email"]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS shop_customers (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  name TEXT,
  phone_e164 TEXT NOT NULL CHECK (phone_e164 ~ '^\\+[1-9][0-9]{7,14}$'),
  email TEXT,
  whatsapp_opt_in_at TIMESTAMPTZ,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, phone_e164)
);

CREATE TABLE IF NOT EXISTS shop_vehicles (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  reg_number TEXT NOT NULL CHECK (reg_number ~ '^[A-Z0-9]{6,11}$'),
  make TEXT,
  model TEXT,
  year INTEGER,
  fuel_type TEXT CHECK (fuel_type IS NULL OR fuel_type IN ('petrol', 'diesel', 'cng', 'ev', 'hybrid')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, customer_id, reg_number)
);

CREATE TABLE IF NOT EXISTS shop_appointments (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  location_id TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  service_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  vehicle_id TEXT,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  block_starts_at TIMESTAMPTZ NOT NULL,
  block_ends_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('held', 'pending', 'confirmed', 'completed', 'cancelled', 'no_show', 'expired')),
  hold_expires_at TIMESTAMPTZ,
  source TEXT NOT NULL CHECK (source IN ('web', 'whatsapp', 'admin', 'agent')),
  notes TEXT,
  public_token TEXT NOT NULL UNIQUE,
  cancelled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  CHECK (block_starts_at <= starts_at AND block_ends_at >= ends_at)
);
CREATE INDEX IF NOT EXISTS idx_sa_appointments_resource_time ON shop_appointments (resource_id, block_starts_at);
CREATE INDEX IF NOT EXISTS idx_sa_appointments_org_time ON shop_appointments (org_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_sa_appointments_customer ON shop_appointments (org_id, customer_id);

CREATE TABLE IF NOT EXISTS shop_notifications (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  appointment_id TEXT,
  channel TEXT NOT NULL CHECK (channel IN ('email', 'whatsapp')),
  template TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'sent', 'failed', 'skipped')),
  scheduled_for TIMESTAMPTZ NOT NULL,
  provider_message_id TEXT,
  error TEXT,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sa_notifications_due ON shop_notifications (status, scheduled_for);

CREATE TABLE IF NOT EXISTS shop_audit_log (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('user', 'agent', 'customer', 'system')),
  actor_ref TEXT,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT,
  details JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sa_audit_log_org_time ON shop_audit_log (org_id, created_at);
`,
  },
  {
    version: 2,
    name: "shopassist-customer-access",
    sql: `
-- Private "my bookings" links for customers (no login). Only a SHA-256 hash
-- of the secret is stored; the secret itself is shown once to the customer.
CREATE TABLE IF NOT EXISTS shop_customer_access (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_sa_customer_access_customer ON shop_customer_access (org_id, customer_id);
`,
  },
];
