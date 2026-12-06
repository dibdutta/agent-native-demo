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
