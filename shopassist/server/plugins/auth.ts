import { createToolkitAuthPlugin } from "@agent-native/toolkit/app/auth/server";

export default createToolkitAuthPlugin({
  // Pages signed-out visitors may open. "/b" = public shop pages (/b/<slug>);
  // keep in sync with PUBLIC_PAGE_PREFIXES in app/lib/public-paths.ts.
  workspaceAppPublicPaths: ["/", "/b"],
  // Anonymous customer API (shop profile, free times, booking, chat). Each
  // route resolves the shop from the URL and returns customer-safe data only.
  publicPaths: ["/api/public"],
  rootAuth: true,
  // Remove this option to use built-in marketing, or supply an object for custom copy.
  marketing: false,
});
