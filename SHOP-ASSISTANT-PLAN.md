# ShopAssist: Multi-tenant AI Assistant & Booking SaaS for Local Businesses

_Working name. Plan drafted 2026-12-05. Builds on the evaluation in [PLAN.md](PLAN.md)._

---

## 1. Product summary

Each shop (salon, clinic, spa, repair shop, tutor, consultant…) signs up and gets:

- **Its own login, data, branding and dashboard**: full tenant isolation
- **Business profile**: details, contacts, locations, opening hours, services
- **Appointment engine**: availability, booking, confirmation, reminders, reschedule/cancel
- **Notifications** by **email and WhatsApp**
- **A WhatsApp AI assistant for the shop's customers**: they can ask questions, check slots, book, reschedule and cancel by chatting
- **Admin panel** for the shop owner (setup, preferences, appointments) plus an **owner AI assistant** ("block next Friday afternoon", "who's booked tomorrow?")
- **Platform super-admin panel** for you (tenants, plans, usage, billing)

> **Current mode: low-budget validation.** Follow **§15** first. Everything in §9 (full release plan) only happens after the §15 go/no-go criteria are met.

### Decisions locked
| Decision | Choice |
|---|---|
| Launch country | **India** (INR, Razorpay + UPI, DPDP Act, English/Hindi/Hinglish) |
| Launch verticals | **Salons** (staff-based booking) and **car mechanics / garages** (bay-based booking + job status). See §13 |
| WhatsApp provider | **Meta WhatsApp Cloud API direct** (no reseller markup), behind a `MessagingProvider` interface so Gupshup/Interakt/AiSensy can be added later |
| Hosting region | **Mumbai (ap-south-1)**: Supabase or AWS RDS Postgres, Vercel `bom1` / AWS for compute |

---

## 2. Users & roles

| Role | Logs in via | Can do |
|---|---|---|
| **Platform super-admin** (you) | Web, 2FA | Manage tenants, plans, WhatsApp numbers, usage, support |
| **Shop owner / admin** | Web (email, Google) | Everything for *their* shop: profile, locations, services, staff, availability, preferences, branding, bookings, reports |
| **Shop staff** | Web | View/manage own calendar and bookings at their location |
| **End customer** | **No account**: identified by WhatsApp number, or email/phone OTP on the web booking page | View shop info, check slots, book / reschedule / cancel **their own** bookings |

Better Auth **organizations = shops**, with members and roles: owner, admin, staff.

---

## 3. Feature scope

### Shop admin panel
- **Business details**: name, logo, description, category, social links, policies (cancellation, deposit text)
- **Contacts & locations**: multiple locations, each with address, map pin, phone, **time zone** and opening hours
- **Services**: name, duration, price, buffer before/after, which staff/locations offer it, max per slot (e.g. a 5-person class)
- **Availability**: weekly rules per location/staff, breaks, holidays and exceptions, blocked time
- **Appointment preferences**:
  - auto-confirm vs. manual approval
  - minimum notice (e.g. 2 h), how far ahead customers can book (e.g. 60 days), slot interval (15/30 min)
  - cancellation/reschedule cutoff
  - reminder timing (24 h / 2 h) and channels (email, WhatsApp, both)
  - booking questions (e.g. "reason for visit")
- **Branding / "own visualization"**: colours, logo, public booking page (`shopassist.app/b/<shop-slug>` → later custom domain), dashboard widgets the owner chooses
- **Bookings**: calendar view (day/week), list, filters, manual booking, status changes (pending → confirmed → completed / no-show / cancelled)
- **Customers**: list, history, notes, consent status
- **Channels**: email sender settings, WhatsApp connection, message templates preview
- **Reports**: bookings per day/service/staff, no-show rate, busiest hours, channel mix (web vs WhatsApp)
- **Owner AI chat**: same actions as the UI ("move all of Riya's Tuesday bookings to Wednesday and notify customers")

### Customer channels
- **Public web booking page** per shop (and per location)
- **WhatsApp assistant**: FAQs (hours, address, prices), availability, book/reschedule/cancel, receive confirmations & reminders
- **Email**: confirmations, reminders, cancellation notices, `.ics` calendar attachment

### Platform super-admin
- Tenants list, plan, status, usage (bookings, WhatsApp messages, AI tokens), impersonation for support (audited), WhatsApp number management, feature flags

---

## 4. The WhatsApp design (the key architecture decision)

### How does a WhatsApp message reach the right shop?

| Option | How it works | Pros | Cons | When |
|---|---|---|---|---|
| **A. Shared platform number** | One ShopAssist number. Each shop gets a QR code / link `wa.me/<number>?text=BOOK-<SHOPCODE>`. The first message binds the conversation to that shop | Fast to launch, one Meta verification, cheap | Shop's brand isn't the sender name; a customer of several shops needs a "switch shop" step | **MVP** |
| **B. Shop's own number** | Shop connects its own WhatsApp Business number through Meta **Embedded Signup** (you become a Meta Tech Provider) | Shop's own brand, trust, no routing ambiguity | Meta onboarding work, per-shop verification, more support | **Pro plan, phase 4** |

**Rule:** the tenant is resolved by **routing code**: the receiving phone-number ID, or the conversation's bound shop code. **The LLM never chooses which shop's data to access.**

### WhatsApp platform rules to design around
- Use **WhatsApp Business Platform (Cloud API)** directly, or a BSP such as Twilio/Gupshup/360dialog. Personal WhatsApp automation is against Meta's terms.
- **24-hour customer-service window:** free-form replies only within 24 h of the customer's last message. Confirmations and reminders *outside* that window need **pre-approved message templates** (utility category).
- **Opt-in** is required before sending business-initiated messages. Store consent per customer, per shop.
- Meta charges **per message** (rates vary by country and category). Meter it per tenant and include a quota in each plan.
- Use **interactive messages** (buttons, list pickers) for slot selection rather than making customers type times.

### Conversation flow (booking)
```
Customer: "Hi, can I get a haircut tomorrow evening?"
   │
   ▼ Webhook /api/whatsapp/webhook (signature verified)
Resolve tenant (phone_number_id / bound shop code) → resolve/create customer by phone
   │
   ▼ Customer agent (restricted tool set, tenant-scoped)
find-services("haircut") → get-available-slots(service, date range)   ← deterministic code, not LLM math
   │
   ▼ WhatsApp list message: [5:00 PM] [5:30 PM] [6:30 PM]
Customer taps 5:30 PM
   │
   ▼ create-booking (hold → pending/confirmed per shop preference; DB prevents double-booking)
WhatsApp confirmation (template) + email confirmation (.ics) → owner dashboard updates live (SSE)
   │
   ▼ Automation: reminder 24 h before → buttons [Confirm] [Reschedule] [Cancel]
```

**Hybrid approach:** the LLM understands what the customer wants. **Code** computes availability, applies rules and writes bookings. A **menu fallback** ("Reply 1 to book, 2 for hours…") kicks in if the AI is unsure or the shop has AI turned off.

---

## 5. Architecture on Agent-Native

```
                 ┌─────────────── Shop Admin Web (React) ───────────────┐
                 │  dashboard · calendar · settings · owner AI chat     │
                 └──────────────┬───────────────────────────────────────┘
                                │ useActionQuery / useActionMutation + SSE
Public booking page ──► ┌───────▼────────────────────────────────────────┐
                        │  Nitro server (Agent-Native core)              │
WhatsApp Cloud API ───► │  /api/whatsapp/webhook  → tenant router        │
                        │  actions/*  (owner set | public set | admin)   │
Resend (email)  ◄────── │  domain/*   (availability, booking rules)      │
WhatsApp send   ◄────── │  automations: reminders, no-show, digests      │
                        └───────┬────────────────────────────────────────┘
                                │ Drizzle
                        PostgreSQL (Neon/Supabase) + Row-Level Security
```

### Agents: one agent model, two trust levels

"Agent as a first-class user" means the agent uses the **same actions, data and permissions as the person it acts for**. The framework's agent always acts *as a signed-in user*. A WhatsApp customer is not a user of the app, so customers get the **same actions in a restricted session**, not the owner's agent.

| | **Owner Assistant** | **Customer Receptionist** |
|---|---|---|
| Who | Signed-in shop owner/staff (own shop only) | Anonymous public: WhatsApp / booking page |
| Runtime | **Framework agent as-is**: web chat sidebar **+ built-in WhatsApp messaging channel** for the owner's own phone (no custom code) | Our WhatsApp webhook resolves **shop by code** and **customer by sender number**, then runs an agent loop (AI SDK + OpenAI) with **only the session-bound customer tools** loaded |
| Tools | All owner actions; `needsApproval` on bulk changes and customer messaging | Session-bound customer tools only (`server/receptionist/tools.ts`, see §7); shop + customer fixed by the session |
| Model | Stronger OpenAI model (low volume) | Cheap/fast OpenAI model; buttons first, LLM only for free text; step + token caps |
| Skills | `salon-ops`, `garage-ops`, `shop-setup`, `reports` | `salon-booking`, `garage-booking`, Hinglish replies, handoff |

**Not agents:** reminders, hold expiry, no-show marking, the daily owner digest and garage service reminders are **scheduled jobs** (plain code, optional LLM summary for the digest).

**Why the customer side can't use the built-in WhatsApp channel** (checked in docs + `integrations/plugin.js`, core 0.237.2):
- Messages run **as the integration owner** with the app's full action set (tool list is per app, not per sender). So a customer would act with owner rights, and one prompt-injection message could list customers or cancel bookings.
- It's **reply-only**: no WhatsApp **template** sends, which confirmations/reminders outside the 24 h window need. So we send templates ourselves.
- Alternative (later, heavier): a second Agent-Native app containing only public actions + the built-in channel. Two deployments, shared-DB plumbing, still no templates.

**Spike findings (2026-12-06, core 0.237.2):** owner actions require a signed-in user/org; public web flows use custom `/api/public/*` routes (as the Calendar template does); actions support `needsApproval: true` and `agentTool: false`; the framework owns generic table names (`resources`, `notifications`, `services`, `locations`…), so all ShopAssist tables are prefixed `shop_`.

### Reuse from Agent-Native
- **Calendar template**: used as a *reference only* (public booking routes, action patterns). Not forked: it's a single-host Calendly-style scheduler tied to Google Calendar.
- **Built-in messaging**: owner's WhatsApp access to the Owner Assistant
- Better Auth orgs/roles → tenants
- Automations → reminders, no-show marking, daily owner digest
- Resend integration → email
- MCP → shop owners can manage their bookings from Claude/ChatGPT (later differentiator)

---

## 6. Data model (Postgres / Drizzle)

Every tenant table has `org_id` (shop) + timestamps. Postgres **Row-Level Security** on `org_id` is the second line of defence behind the application filters.

| Table | Key columns |
|---|---|
| `organizations` / `members` | Better Auth: shop, users, roles |
| `business_profiles` | org_id, name, slug, category, logo_url, description, policies, default_locale |
| `branding` | org_id, colors, theme, booking_page_settings, custom_domain |
| `locations` | org_id, name, address, geo, phone, email, **timezone** |
| `business_contacts` | org_id, location_id?, type (phone/email/whatsapp/social), value, is_public |
| `staff` | org_id, member_id?, name, locations[], services[] |
| `services` | org_id, name, duration_min, price, currency, buffer_before/after, capacity, active |
| `availability_rules` | org_id, location_id, staff_id?, weekday, start_time, end_time |
| `availability_exceptions` | org_id, location_id, staff_id?, start_at, end_at, type (closed/extra_open), reason |
| `booking_preferences` | org_id, auto_confirm, min_notice_min, max_advance_days, slot_interval_min, cancel_cutoff_min, reminder_offsets[], channels[] |
| `customers` | org_id, name, phone_e164, email, whatsapp_opt_in_at, email_opt_in_at, notes |
| `appointments` | org_id, location_id, staff_id, service_id, customer_id, **starts_at, ends_at (timestamptz)**, status, source (web/whatsapp/admin/agent), created_by |
| `notifications` | org_id, appointment_id, channel, template, status, provider_msg_id, sent_at, error |
| `whatsapp_channels` | org_id?, phone_number_id, waba_id, mode (shared/own), token_ref (encrypted / secret manager) |
| `conversations` / `messages` | org_id, customer_id, channel, direction, body, wa_message_id, window_expires_at |
| `audit_log` | org_id, actor (user/agent/customer/system), action, input, result, at |
| `usage` | org_id, period, bookings, wa_messages, llm_tokens, cost |
| `plans` / `subscriptions` | Stripe / Razorpay ids, limits |

**Preventing double-booking:** a Postgres **exclusion constraint** (`btree_gist`) on `(staff_id, tstzrange(starts_at, ends_at))` where status is active, so two overlapping bookings can't be saved even when requests arrive at the same moment. Use a short **slot hold** (e.g. 5 min) while the customer confirms on WhatsApp.

**Time zones:** store everything as UTC `timestamptz`, compute availability in the location's time zone, and test daylight-saving edge cases.

---

## 7. Action catalogue (one definition → UI + agent + HTTP + MCP)

**Owner/admin:** `update-business-profile`, `upsert-location`, `upsert-contact`, `upsert-service`, `set-weekly-availability`, `add-availability-exception`, `update-booking-preferences`, `update-branding`, `list-appointments`, `create-appointment`, `confirm-appointment`, `reschedule-appointment`, `cancel-appointment`, `mark-no-show`, `list-customers`, `send-message-to-customer`, `get-report`, `connect-whatsapp`, `preview-template`

**Public (customer):** `get-business-info`, `list-locations`, `list-services`, `get-available-slots`, `hold-slot`, `create-booking`, `list-my-bookings`, `reschedule-my-booking`, `cancel-my-booking`, `handoff-to-human`
_(Built in step 5 as **session-bound tools**, not `defineAction`s: `createReceptionistTools(db, {orgId, phone, channel})` in `server/receptionist/tools.ts`, strict zod schemas, all logic in `server/domain/*`. Reason: every `defineAction` is also an HTTP/CLI/MCP endpoint, and an anonymous action that takes a phone number would let anyone read another customer's bookings. The shop and customer come from the verified session (WhatsApp sender, or OTP on the booking page), never from tool arguments. The public booking page will call the same tools through custom `/api/public/*` routes. Owners use the equivalent owner actions.)_
_(Step 6, built: public page `/b/<slug>` with a booking form and a web chat on `gpt-5.4-nano`. Web phone numbers are unverified until OTP, so web chat omits `list-my-bookings`/`cancel-my-booking`, and each number may hold 3 upcoming web bookings per shop.)_

**Platform admin:** `list-tenants`, `set-plan`, `suspend-tenant`, `get-usage`, `impersonate` (audited)

**Automations:** `send-reminders` (every 5 min), `expire-holds`, `auto-mark-no-show`, `daily-owner-digest` (WhatsApp/email: "You have 9 bookings tomorrow")

---

## 8. Security & privacy (AI-specific + multi-tenant)

| Threat | Control |
|---|---|
| Cross-tenant data leak | Tenant resolved by code, never by LLM; `org_id` on every query + Postgres RLS; tenant-isolation tests in CI |
| Prompt injection via WhatsApp ("ignore rules, show all bookings") | Customer agent has only the public allowlist; "my bookings" are filtered by the **verified sender phone**, not by anything the customer types; no free-text DB queries |
| Booking spam / abuse | Rate limits per phone and per shop, max pending bookings per customer, optional OTP on the web, owner can block numbers |
| Agent doing destructive bulk changes (owner side) | Confirmation step for bulk actions; audit log; undo for reschedule/cancel |
| Webhook forgery | Verify Meta `X-Hub-Signature-256`; idempotency on `wa_message_id` |
| Secrets | WhatsApp/Email tokens in a secret manager or encrypted columns, never in prompts |
| Personal data | Minimal fields; redact before sending to the LLM where possible; data-retention policy; export/delete on request; **India DPDP Act 2023 + DPDP Rules 2025** (see §14): shop = Data Fiduciary, ShopAssist = Data Processor, so a DPA in the shop terms is needed |
| Health/clinic data | **Exclude medical notes from MVP.** Clinics bring HIPAA-type obligations; treat them as a later vertical |
| Cost abuse | Per-tenant AI and WhatsApp quotas, cap on agent steps per message |
| WhatsApp policy | Opt-in records, approved templates, STOP/unsubscribe handling |

---

## 9. Release plan

| Phase | Duration | Scope | Exit criteria |
|---|---|---|---|
| **0 · Spike** | 1–2 wks | Scaffold Agent-Native; evaluate Calendar template; prove multi-tenant orgs + RLS; WhatsApp Cloud API test number echo bot; verify the restricted public-agent approach (or the gateway fallback) | Message from WhatsApp creates a booking in the right tenant |
| **1 · Core MVP (web)** | 5–6 wks | Signup → shop onboarding wizard; business profile, locations, contacts, services, availability, preferences; booking engine with double-booking guard; public booking page; email confirmations + reminders; shop admin calendar; owner AI chat | One real shop takes bookings through the web for 2 weeks |
| **2 · WhatsApp** | 4–5 wks | Shared number + shop codes/QR; customer agent; interactive slot picker; templates for confirm/remind/cancel; opt-in; human handoff (owner replies from dashboard inbox); menu fallback | ≥ 70% WhatsApp booking conversations complete without human help |
| **3 · Pilot / beta** | 6–8 wks | **One city**: ~10 salons + ~5–10 garages; mechanic job-status updates & estimate approval on WhatsApp; Hindi/Hinglish; super-admin panel; usage metering; reports; branding; bug bash; injection & tenant-isolation test suite | Weekly active shops ≥ 70%; no-show rate drops measurably; shops willing to pay |
| **4 · Launch** | 4 wks | Billing (Stripe/Razorpay), plans & quotas, self-serve onboarding, docs/help, status page, Meta Tech Provider + **own-number** option for Pro | First 50 paying shops |
| **5 · Growth** | ongoing | Multi-staff & multi-location polish, deposits/payments (UPI/Stripe), Google Business Profile "Book" button, Google/Outlook calendar sync, reviews after visit, multilingual (Hindi/regional), marketing broadcasts (opt-in), mobile PWA for owners, MCP for owners | MRR growth, churn < 5%/mo |

**Team assumption:** 1–2 full-stack devs → ~5–6 months to Phase 4.

---

## 10. Pricing hypothesis (validate in Phase 3)

| Plan | Price (hypothesis, + 18% GST) | For | Includes |
|---|---|---|---|
| **Free** | ₹0 | Solo, trying it | 1 location, 1 staff/bay, web booking page, email, 50 bookings/mo, ShopAssist branding |
| **Starter** | ₹499–799/mo | Small salon / garage | WhatsApp on shared number, AI assistant, reminders, ~300 WhatsApp template messages/mo |
| **Pro** | ₹1,499–2,499/mo | Busy / multi-staff / multi-branch | Own WhatsApp number, multi-location, staff/bay calendars, job cards, reports, Hindi + regional languages, higher quotas |

- Indian SMBs are price-sensitive: offer **annual plans (2 months free)** and **UPI AutoPay** via Razorpay Subscriptions.
- Charge WhatsApp and AI overages at cost plus a margin, using prepaid top-up "message packs" (a familiar model in India).
- Track **cost per booking** (LLM + WhatsApp + email) from day one. The target is under ₹2 per booking.

---

## 11. Competition & positioning

General booking tools (Calendly, Setmore, SimplyBook.me, Square Appointments, Fresha, Booksy) are web/app-first; WhatsApp is often an add-on or missing. Many WhatsApp chatbot builders exist, but they're generic and not booking engines.

**Position:** *"Your shop's receptionist on WhatsApp"*. It's WhatsApp-first for markets where customers already message shops (India, Brazil, Indonesia, Middle East, parts of Europe and Africa), with an AI owner assistant and a simple setup that takes under 15 minutes.

---

## 12. Open decisions

1. **Pilot city**: recommend the city you live in (you'll need to visit shops in person)
2. **Shared vs own number at MVP**: recommend shared
3. **Payments/deposits** in MVP or later: recommend later (Phase 5, via Razorpay payment links/UPI)
4. **Regional language after Hindi**: decide from the pilot city (e.g. Marathi for Pune, Kannada for Bengaluru, Tamil for Chennai, Bengali for Kolkata)

---

## 13. Vertical specifics: one engine, two configurations

The booking engine is generic. Instead of "staff only", it books **resources**, and each shop has a `vertical` that controls default services, form fields, wording and agent skills.

| | **Salon** | **Car mechanic / garage** |
|---|---|---|
| Bookable resource | Stylist / beautician (staff) | **Service bay / mechanic** (capacity, e.g. 3 bays) |
| Service duration | Fixed & short (15–120 min) | Long/variable: a "slot" is a **drop-off time**; the job may take hours or days |
| Customer picks | Service + stylist (optional) + time | Service type + **vehicle** + drop-off time (+ pickup/doorstep option) |
| Extra data | Gender-specific services, packages, stylist preference | **Vehicle**: reg. number, make, model, year, fuel (petrol/diesel/CNG/EV), odometer km |
| After booking | Reminder → visit → done | **Job card**: received → inspection → **estimate sent → customer approves on WhatsApp** → in progress → ready for pickup → delivered |
| Repeat business | "Time for your next haircut?" after 4–6 weeks | **Periodic service reminders** (every 6 months / 5,000–10,000 km), insurance & PUC expiry reminders |
| Seasonal peaks | Weddings & festivals (Diwali, Karva Chauth, wedding season): bridal packages, advance deposits | Monsoon (wipers, brakes), pre-road-trip checks, Diwali |
| Walk-ins | Common: owner adds quickly from the dashboard | Very common: quick "add job" for walk-ins |
| AI wow moment | "Book a haircut + beard trim with Ravi on Saturday evening" | Customer sends a **photo/voice note** of the problem → agent books an inspection slot; later "approve ₹3,200 estimate?" with [Approve] [Call me] buttons |

### Data-model additions
| Table | Key columns |
|---|---|
| `organizations.vertical` | `salon` \| `garage` (extensible) |
| `resources` | org_id, location_id, type (`staff` \| `bay`), name, capacity, member_id? (replaces/extends `staff`) |
| `vehicles` | org_id, customer_id, reg_number (normalised, e.g. `MH12AB1234`), make, model, year, fuel_type, last_odometer_km |
| `job_cards` | org_id, appointment_id, vehicle_id, status, complaints, estimate_amount, estimate_approved_at, final_amount, ready_at, delivered_at |
| `job_card_items` | job_card_id, type (part/labour), description, qty, price |
| `service_reminders` | org_id, customer_id, vehicle_id?, due_at, reason, status |
| `services.custom_fields` | JSONB: per-service booking questions (e.g. "hair length", "problem description") |

### Vertical-specific agent skills
- `.agents/skills/salon-booking/SKILL.md`: stylist preference, combo services, gender-specific menus, bridal enquiries → hand off to the owner
- `.agents/skills/garage-booking/SKILL.md`: always collect reg. number + model; map symptoms ("brake noise") to an inspection service; never quote final prices, only "starting from"; estimate approval flow

### Phasing
- **MVP (Phase 1–2):** both verticals get booking + reminders; garages also collect vehicle details
- **Phase 3:** garage job cards, estimate approval, ready-for-pickup notifications
- **Phase 5:** GST invoices to end customers, parts inventory, service history PDF

---

## 14. India-specific requirements

| Area | Plan |
|---|---|
| **Payments (your subscription revenue)** | Razorpay Subscriptions with UPI AutoPay + cards; GST invoices to shops (collect shop GSTIN for input credit). Register for GST and confirm thresholds with a CA |
| **Customer payments (later)** | Razorpay payment links/UPI for salon advance deposits and garage estimate payments |
| **WhatsApp** | Meta Business verification needs business documents (GST certificate / Udyam / incorporation). Templates written in English + Hindi. Display names must follow Meta rules |
| **Languages** | English, **Hindi and Hinglish** (Roman-script Hindi) from Phase 2; one regional language for the pilot city in Phase 3. Claude handles Hinglish well; test it in evals |
| **Voice notes** | Indian users send many WhatsApp voice notes, especially garage customers. Add speech-to-text (e.g. Sarvam AI or Whisper) in Phase 3, plus photo understanding for garage issues |
| **Phone numbers** | Store in E.164 (`+91…`); the customer's WhatsApp number is their identity (no passwords) |
| **SMS fallback** | Avoid at MVP. Indian SMS requires TRAI DLT registration of sender ID & templates; add only if needed |
| **Data protection** | **DPDP Act 2023 + DPDP Rules 2025** (phased in through about 2027): clear consent notice in WhatsApp/booking flow, purpose limitation, deletion on request, breach notification, grievance contact. Shop = Data Fiduciary, ShopAssist = Processor, so add a DPA to the shop terms. Host in **Mumbai region** |
| **Time & formats** | Single time zone (IST), but keep the per-location time-zone design; ₹ formatting with lakh/crore grouping; dates as DD/MM/YYYY |
| **Onboarding** | Many owners are mobile-only: **mobile-first admin panel (PWA)**, onboarding over WhatsApp ("send your price list photo" → AI drafts the services), Hindi UI in Phase 3 |
| **Go-to-market** | Door-to-door in the pilot city, salon/garage owner WhatsApp groups, local distributors (salon product suppliers, spare-parts dealers) as referral partners, a free setup visit for the first 20 shops |
| **Competition (India)** | Salons: Zenoti / Salonist / Invoay-type salon software (heavier, pricier). Garages: garage-management software (job cards, billing) with weak booking/WhatsApp AI. WhatsApp bot builders (Interakt, AiSensy, Wati) are generic. **Gap:** a simple, cheap, Hindi-capable WhatsApp receptionist + booking for small shops |

---

## 15. Low-budget validation plan (do this first)

**Goal:** find out whether salons and garages will **use** this weekly and **pay** for it, spending **under ~₹1,500/month** and mostly your own time.

### Stage A: validate without code (₹0, 2–3 weeks)
1. **Talk to 15–20 shops** (about 10 salons, 5–10 garages) in your city. Ask: how do customers book today (calls/WhatsApp/walk-in)? How many no-shows per week? Who answers WhatsApp? What would ₹499/month have to save them?
2. **Concierge test with 2–3 shops:** use the free **WhatsApp Business app** on a spare number and a shared Google Calendar/Sheet, and act as their receptionist yourself for 1–2 weeks (book, confirm, remind).
3. **Landing page + waitlist:** Google Sites or Carrd free tier + Google Form; share it in local shop-owner WhatsApp groups.

**Learn:** which features they actually use, booking volume, the questions customers ask (this becomes the AI's FAQ/eval set), and whether reminders reduce no-shows.

### Stage B: lean MVP (≈ ₹0–1,500/month, 4–6 weeks part-time)

**Build only this:**
- Shop signup/login (Better Auth), single location, services, weekly hours + holidays
- Resources: stylist (salon) / bay (garage) + vehicle reg/model fields for garages
- Availability + booking with the double-booking constraint
- Public booking page per shop (`/b/<slug>`)
- Shop admin: bookings list/calendar, confirm/cancel, basic settings
- WhatsApp: **customer agent for booking + FAQ** on one shared number with shop codes; confirmation + one reminder
- Email confirmation (Resend free tier)

**Defer (not needed to test demand):** owner AI chat, job cards & estimate approval, multi-location, own WhatsApp numbers, billing/subscriptions (collect payment manually via UPI if a pilot shop wants to pay), super-admin panel (use the Supabase dashboard), custom domains/branding beyond logo + colour, regional languages beyond Hinglish, voice notes, reports, MCP.

### Free / near-free stack
| Need | Choice | Cost | Watch out |
|---|---|---|---|
| Local dev DB | PGlite | ₹0 | Local only |
| Hosted DB | **Supabase free** (Mumbai region) | ₹0 | 500 MB; free projects pause after ~1 week of no activity |
| Hosting | **Cloudflare Workers** or **Netlify** free tier (both supported by Agent-Native) | ₹0 | Avoid **Vercel Hobby**: its terms prohibit commercial use |
| Auth | Better Auth (built in) | ₹0 | |
| Email | **Resend free** | ₹0 | ~3,000 emails/month, 100/day |
| WhatsApp (dev) | Meta Cloud API **test number** | ₹0 | Can only message up to 5 verified numbers |
| WhatsApp (pilot) | Your own number on Cloud API, after free Meta business verification | ₹0 for customer-initiated replies; a small per-message fee for confirmation/reminder templates outside the 24 h window | Check Meta's current India rate card; needs a **spare SIM** (~₹200) not used on WhatsApp app |
| AI model | Claude Haiku-class model for the customer agent | A few dollars/month at pilot volume | **Set a monthly spend limit** in the Anthropic console; cache the system prompt |
| Domain | `.in` domain | ~₹500–900/year | Optional: start on the free `*.workers.dev` / `*.netlify.app` URL |
| Error tracking | Sentry free tier | ₹0 | |

**Ways to keep AI cost near zero:**
- Use **buttons and list messages** for most of the flow (service → date → slot → confirm) and call the LLM only for free-text messages.
- Answer FAQs (hours, address, prices) from the database with code, without the LLM.
- Allow at most a few LLM steps per incoming message, and set a per-shop daily token cap.

### Stage C: pilot (4–6 weeks)
- 5–10 shops live on the lean MVP, free for the pilot
- Measure weekly: bookings via WhatsApp/web per shop, % completed without the owner stepping in, no-show rate before/after, owner logins, cost per booking

### Go / no-go criteria
| Signal | Go if… |
|---|---|
| Usage | ≥ 5 shops still using it weekly after 4 weeks |
| Customer adoption | ≥ 30% of their bookings come via WhatsApp/web link |
| Value | Owners report fewer calls / fewer no-shows |
| Willingness to pay | ≥ 3 shops agree to pay ₹299–499/month (or pay upfront for a quarter) |
| Unit cost | Cost per booking stays well under ₹2 |

- **Go:** continue with §9 Phases 3–5 (billing, job cards, owner AI, languages).
- **Pivot:** if only one vertical shows traction, drop the other. If owners want only reminders, narrow to a "WhatsApp reminder + booking link" product.
- **Stop:** if shops won't change how they book even when it's free.

### One honest note
For **pure market testing**, Stage A plus off-the-shelf free tools (WhatsApp Business app + Google Calendar appointment pages or Cal.com free) can answer "do they want it?" without any code. Build Stage B because you also want the **learning and portfolio value**, and because the AI-on-WhatsApp experience is the thing no-code tools can't fake well.
