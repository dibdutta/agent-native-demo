# Agent-Native: Evaluation, Demo Plan & Product Plan

_Researched 2026-12-05 from agent-native.com/docs and github.com/BuilderIO/agent-native._

---

## 1. What Agent-Native actually is

An **open-source (MIT) TypeScript framework from Builder.io** for apps where the **AI agent and the UI share the same database, actions and app state**.

| Piece | What it means in practice |
|---|---|
| `defineAction()` (Zod-typed) | One definition becomes an **agent tool + React hook + HTTP endpoint + CLI command + MCP tool + A2A tool** |
| Shared data | Agent and UI read/write the same **PostgreSQL** (via Drizzle). Changes stream to the UI over SSE |
| Shared state | UI writes `application_state` (current page, selection) → the agent knows what the user is looking at |
| `AGENTS.md` + `.agents/skills/*/SKILL.md` | Always-on instructions + on-demand skills (same model as Claude Code skills) |
| Automations, sub-agents, MCP, A2A | Scheduled jobs, event triggers, agent-to-agent calls across apps |

**Stack:** React + Vite + Nitro server, Drizzle ORM, Better Auth (orgs/roles), Tailwind/shadcn, pnpm, Node ≥ 22.22.
**Database:** PostgreSQL only. PGlite (in-process WASM Postgres) locally; Neon / Supabase / RDS / Railway etc. in production.
**LLMs:** Anthropic, OpenAI, OpenRouter, Google, OpenAI-compatible endpoints, Ollama, or Builder.io managed.
**Deploy:** Node, Docker, Vercel, Netlify, Cloudflare Workers.
**Maturity:** ~7.8k GitHub stars, ~10k commits, very active, **still 0.x with breaking changes** (e.g. 0.177.0 changed migrations). I couldn't confirm the current npm version or release cadence.

**What makes it different:** most "AI apps" bolt a chatbot onto a CRUD app, and the bot can't do what the buttons do. Here **every button is also an agent tool**, so "click it" and "ask the agent to do it for all 40 rows" use the same code path, the same validation and the same permissions.

---

## 2. Is it a good portfolio skill?

**Yes, as long as you present it the right way.**

The framework name alone is a weak signal; it's young and niche. The **underlying pattern** is a strong signal and it carries over to other stacks:

- Designing a **single action layer** used by both UI and agent (tool design, Zod schemas, permissions)
- **MCP server/client** exposure of your app (hot skill in 2026)
- **Human-in-the-loop** UX: agent proposes, user reviews/approves in the same UI
- Multi-tenant data scoping (`owner_email`, shares, orgs) with an agent that **must respect it**
- Scheduled/background agents, evals and cost control

**How to frame it on a CV/portfolio:**
> "Built an agent-native B2B app (TypeScript, React, Postgres/Drizzle, Claude): one typed action layer exposed to UI, agent, REST and MCP; human-in-the-loop approvals; scheduled agents; deployed on Vercel + Neon."

Don't write "Agent-Native expert". Write what you built and which patterns you used.

---

## 3. Productizable or only a demo/POC?

**It can be productized.** The output is an ordinary TS/React/Postgres app that you own (MIT, self-hostable, any Postgres, any LLM). Builder.io itself ships its templates as hosted products.

| Factor | Assessment |
|---|---|
| License / lock-in | MIT, self-host, standard Postgres + Drizzle → low lock-in on data. Medium lock-in on app structure (actions, runtime conventions) |
| Production features | Auth with orgs/roles, migrations, row ownership, SSE sync, multiple deploy targets: enough for a real SaaS |
| **API churn** | **Main risk.** 0.x with breaking changes → pin versions, keep business logic in plain TS modules that actions call |
| Vendor backing | Builder.io: good for longevity, but the roadmap follows their commercial interests |
| LLM cost & reliability | Your problem regardless of framework: needs budgets, evals, guardrails |
| Moat | **The framework gives you no moat.** It comes from domain depth, data and workflow fit |

**Is it really a value addition?**
- **Yes** for workflow-heavy apps on structured data where users do repetitive multi-step work (triage, reconcile, follow up, bulk edit) and want to see and approve what the agent did.
- **No** for a single LLM call ("summarize this"), fixed pipelines, or apps without meaningful shared data. A plain API call or a workflow engine is simpler for those.

---

## 4. Demo use cases (pick one for the demo)

All of these use Postgres heavily and show the shared UI and agent action layer.

| # | Use case | DB tables | "Wow" moment in the demo | Effort |
|---|---|---|---|---|
| A | **Support ticket desk** | customers, tickets, messages, tags, sla_policies | "Triage all unassigned tickets, draft replies for billing ones" → rows update live in the UI, drafts await approval | Low |
| B | **Expense / invoice tracker** | vendors, invoices, line_items, budgets, approvals | Drop 10 PDF invoices → agent extracts, matches vendors, flags duplicates & over-budget | Medium |
| C | **Recruiting pipeline (mini-ATS)** | jobs, candidates, applications, stages, interviews | "Score new applicants for the backend role and move the top 5 to screening" | Medium |
| D | **Inventory & orders for a small shop** | products, stock_moves, orders, suppliers | "What's running low? Draft POs to suppliers" + scheduled daily reorder check | Medium |
| E | **Real-estate / sales lead CRM** | leads, properties, activities, follow_ups | Scheduled agent writes follow-up tasks every morning; user approves in the UI | Low–Med |

**Recommendation for the demo: A (Support desk).** It's the quickest to build, the easiest to explain, and it shows every feature. It's also the base for the product in §6.

---

## 5. Demo build plan (about 1–2 weeks part-time)

### Setup
```bash
npx --yes @agent-native/core@latest create support-desk --standalone --template chat
cd support-desk && corepack enable && pnpm install
pnpm add @electric-sql/pglite@^0.5.8      # local DB
echo 'DATABASE_URL=pglite:./data/pglite' >> .env
echo 'ANTHROPIC_API_KEY=...' >> .env
pnpm dev                                    # "Continue as local dev"
```
Later: switch `DATABASE_URL` to a free **Neon** or **Supabase** Postgres to show a real DB integration.

### Milestones
| Day | Deliverable |
|---|---|
| 1 | Scaffold, read generated `AGENTS.md`, run `pnpm action hello`, pin `@agent-native/core` version |
| 2 | Drizzle schema (`server/db/schema.ts`): customers, tickets, messages, tags, sla_policies, use `ownableColumns()`; seed script with ~200 realistic tickets |
| 3–4 | Actions: `list-tickets`, `get-ticket`, `assign-ticket`, `set-priority`, `add-tag`, `draft-reply`, `send-reply` (requires approval), `ticket-stats` |
| 5–6 | UI: ticket list + detail + stats dashboard via `useActionQuery/useActionMutation`; write `navigation` state so "this ticket" works in chat |
| 7 | Skills: `.agents/skills/triage/SKILL.md`, `.agents/skills/reply-style/SKILL.md`; tighten `AGENTS.md` rules (never send without approval) |
| 8 | Automation: hourly SLA-breach check → tags + notification |
| 9 | Expose as **MCP server** → drive it from Claude Desktop / Claude Code |
| 10 | Deploy: Vercel + Neon, Better Auth with Google sign-in, `pnpm migrate:production` |
| 11–12 | README, architecture diagram, 3-minute Loom video, write-up/blog post |

### Demo script (3 minutes)
1. Show the normal UI: tickets, filters, manual assign. _"A regular app."_
2. Chat: _"Triage all unassigned tickets from today."_ Rows re-prioritize and tag live.
3. Open a ticket: _"Draft a reply to this one."_ Agent knows "this" from UI state. Draft appears and the user approves it.
4. Run `pnpm action ticket-stats` in the terminal: the same action from the CLI.
5. Claude Desktop via MCP: _"How many urgent tickets are breaching SLA?"_
6. Show the SLA automation log.

---

## 6. Real-world product: **"DeskPilot": an agent-native helpdesk for small SaaS & e-commerce teams**

### Problem
Teams of 2–15 support people use Zendesk/Freshdesk/Help Scout (expensive, AI sold as add-ons) or a shared Gmail inbox (no structure). Their AI options are either a customer-facing chatbot, or "AI suggestions" that can't take actions in the helpdesk.

### Product thesis
A helpdesk where **every operation a human agent can do, the AI can also do, in bulk, under approval rules**: triage, tag, route, draft, merge duplicates, look up the order in Shopify/Stripe, issue a refund below a set limit, write the macro, and report on trends.

### Target customer (ICP)
- Shopify / WooCommerce stores and small B2B SaaS, 2–15 support seats, 500–10k tickets/month
- Pain: slow first response, repetitive "where's my order / refund / password" tickets

### Differentiators
1. **Agent = colleague, not chatbot.** Same permissions model as human staff and an audit trail for every action.
2. **Approval policies** per action ("auto-send for order-status replies, require approval for refunds > $50").
3. **MCP-native.** Customers can run their desk from Claude/ChatGPT/Cursor, and connect their own MCP tools.
4. **Self-hostable / BYO LLM key** option for privacy-sensitive buyers (MIT stack makes this cheap to offer).

### Architecture
```
Email (Resend/Postmark inbound) ─┐
Shopify / Stripe webhooks ───────┼─► Nitro server ─► actions/*.ts ◄─ Agent (Claude)
Web widget ──────────────────────┘        │               ▲
                                          ▼               │ AGENTS.md + skills
                                Postgres (Neon) via Drizzle
                                 tenants, users, tickets, messages,
                                 customers, orders_cache, policies,
                                 action_audit_log, llm_usage
                                          │
                                 SSE ─► React UI       MCP / A2A ─► external agents
```
- Keep **domain logic in plain TS modules** (`server/domain/*`) that actions wrap, to limit damage from framework churn.
- Add pgvector for knowledge-base retrieval (help-center articles, past resolved tickets).
- `action_audit_log` + `llm_usage` tables from day one (trust + cost control + billing).

### Release plan

| Phase | Timeline | Scope | Exit criteria |
|---|---|---|---|
| **0 · Demo** | Weeks 1–2 | §5 demo, public repo, video | Demo works end-to-end on Vercel+Neon |
| **1 · Validation** | Weeks 3–5 | 15–20 interviews with Shopify/SaaS support leads; landing page + waitlist; manual "concierge" triage on one real inbox | ≥ 5 teams say they'd pilot; ≥ 50 waitlist signups |
| **2 · Private alpha** | Weeks 6–12 | Email inbound/outbound, multi-tenant orgs, Shopify integration, approval policies, audit log, KB retrieval, eval suite (golden tickets) | 3 design partners using it daily; ≥ 30% tickets auto-triaged correctly |
| **3 · Closed beta** | Months 4–5 | Stripe integration, Slack notifications, SLA automations, analytics dashboard, MCP server, onboarding flow, usage metering, Stripe billing | 10–20 teams; weekly retention ≥ 70%; LLM cost < 20% of revenue per seat |
| **4 · Public launch** | Month 6 | Self-serve signup, pricing, docs, Shopify App Store listing, Product Hunt / Indie Hackers launch | First 25 paying teams |
| **5 · Growth** | Months 7–12 | Live chat widget, WhatsApp, more integrations (WooCommerce, HubSpot), SOC 2-lite controls, self-hosted tier | $5–10k MRR; churn < 5%/mo |

### Pricing hypothesis
- **Starter** $19/seat/mo: helpdesk + AI triage & drafts (fair-use AI credits)
- **Pro** $49/seat/mo: auto-actions with policies, Shopify/Stripe, automations, MCP
- **BYO-key / self-host** license for privacy-focused teams
- Benchmark: Zendesk/Freshdesk AI add-ons are priced per resolution or per seat on top of base plans, so there's room to undercut them.

### Key metrics
First-response time ↓, % tickets auto-resolved/triaged, approval-acceptance rate of drafts (quality proxy), LLM cost per ticket, weekly active seats, net revenue retention.

### Risks & mitigations
| Risk | Mitigation |
|---|---|
| Framework breaking changes (0.x) | Pin versions, domain logic outside actions, upgrade monthly behind e2e tests |
| Agent takes a wrong action (refund, wrong reply) | Approval policies, dry-run mode, audit log, undo for reversible actions, eval suite in CI |
| LLM cost blow-up | Per-tenant budgets, cheap model for triage / strong model for drafts, prompt caching, `llm_usage` metering |
| Crowded market (Zendesk AI, Intercom Fin, Gorgias) | Niche ICP (small Shopify/SaaS), price, transparent "agent as teammate" UX, MCP/BYO-key |
| Data privacy / PII | Tenant isolation via ownership filters, PII redaction before LLM, regional Postgres, DPA |

---

## 7. Bottom line
- **Learn it?** Yes. It's a cheap way to learn the patterns of agent-native apps that are becoming standard (shared action layer, MCP, human-in-the-loop, skills).
- **Portfolio?** Yes, if you show a real database-backed app with a clear demo video and write-up, and lead with the patterns rather than the framework name.
- **Product?** It's viable. The stack is production-capable and MIT. Customers will pay for the domain workflow, not for the framework. Build the demo first (Phase 0) and only commit to the product after Phase 1 validation.
