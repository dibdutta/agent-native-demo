# agent-native-demo

Exploring [Agent-Native](https://www.agent-native.com/) by building **ShopAssist**: a multi-tenant AI booking assistant for salons and garages in India, with WhatsApp booking.

- [PLAN.md](PLAN.md): Agent-Native evaluation, demo use cases, portfolio and product assessment
- [SHOP-ASSISTANT-PLAN.md](SHOP-ASSISTANT-PLAN.md): ShopAssist product plan, architecture, agents, release and low-budget validation plan
- [shopassist/](shopassist/): the POC app (Agent-Native, TypeScript, Postgres/Drizzle, OpenAI)

## Run the POC

```bash
cd shopassist
corepack enable && pnpm install
cp .env.example .env   # add OPENAI_API_KEY
pnpm test              # domain tests on in-memory Postgres
pnpm dev
```

## Demo walkthrough

Open http://localhost:8080 after `pnpm dev`.

| Who | Where | What to show |
|---|---|---|
| Shop owner | `/shop/setup` | Profile, address, PIN, Google Maps link, contact details, services, hours, holidays |
| Shop owner | `/shop` → **Public page** / copy link | The shop's unique customer link `/b/<slug>` |
| Customer (no login) | `/b/<slug>` | Shop details, map, hours, contacts; **Book online** (form) or **Chat to book** (AI) |
| Shop owner | `/shop` | The new booking appears; confirm it (garages approve each booking). **All bookings** lists every booking (next/last 30 days) with status filters and search |
| Customer | `/b/<slug>` → **My bookings** | After booking, the customer gets a private link (saved on that device). It shows only their bookings and lets them cancel; a stranger sees nothing. The chat can also list/cancel their bookings once the link is saved |
| Shop owner | `/chat` | Ask the owner assistant, e.g. "What's booked on Thursday?" |

**Login.** With `AUTH_DISABLED=true` (local default) everyone is the dev owner, so open the public page in the same browser. To show that customers can't reach settings, remove that line from `.env`, restart, sign up as an owner (any email works locally) and open `/b/<slug>` in a private window: `/shop` redirects to sign-in, and owner APIs answer 401.

**AI cost.** Customer chat uses `gpt-5.4-nano` with low reasoning effort (about 3–4k input tokens per message). Change `RECEPTIONIST_MODEL` in `shopassist/server/receptionist/chat.ts` to upgrade. The owner assistant uses `gpt-5.4-mini` (`AGENT_MODEL` in `.env`; also selectable in the chat's model picker or Settings → Agent).

**Demo limits.** Web chat phone numbers aren't verified (no OTP yet), so a customer can only view or cancel bookings through the private link they got when booking (anyone holding that link can too; links expire after 180 days). Each number can hold at most 3 upcoming web bookings per shop. Rate limits are in memory (one server). No emails or WhatsApp messages are sent yet.
