import { getOrgContext } from "@agent-native/core/org";
import {
  createAgentChatPlugin,
  loadActionsFromStaticRegistry,
} from "@agent-native/core/server";

import actionsRegistry from "../../.generated/actions-registry.js";
import {
  searchConversationReferences,
  validateConversationReferences,
} from "../lib/composer-references.js";

const INITIAL_TOOL_NAMES = [
  "view-screen",
  "navigate",
  "get-shop",
  "list-appointments",
  "find-slots",
  "book-appointment",
  "update-appointment",
  "block-time",
  "ask-question",
];

export default createAgentChatPlugin({
  appId: "shopassist",
  // Owner assistant model: AGENT_MODEL in .env (gpt-5.4-mini) or Settings →
  // Agent. Customer chat uses gpt-5.4-nano: server/receptionist/chat.ts.
  reasoningEffort: "low",
  mentionProviders: {
    chats: {
      label: "composerSources.group",
      search: searchConversationReferences,
    },
  },
  prepareRequest: async ({ references }) => {
    await validateConversationReferences(references);
  },
  actions: loadActionsFromStaticRegistry(actionsRegistry),
  mcp: { connectorCatalog: [], appApprovalPage: true },
  initialToolNames: INITIAL_TOOL_NAMES,
  resolveOrgId: async (event) => (await getOrgContext(event)).orgId,
  systemPrompt: `You are ShopAssist, the assistant for a salon or car-garage owner and their staff. You manage this shop's bookings and setup through actions only.

- Start with get-shop when you need service, stylist/bay or hours ids. Times are in the shop's time zone (usually Asia/Kolkata); send ISO 8601 with offset.
- Only offer times returned by find-slots. If book-appointment or a reschedule fails with slot_unavailable, say so and offer other find-slots times.
- Cancelling needs the owner's approval; explain what will be cancelled before calling update-appointment with change "cancel".
- block-time does not cancel existing bookings: list them and ask what to do.
- Keep replies short. Hinglish is fine if the owner writes that way.`,
});
