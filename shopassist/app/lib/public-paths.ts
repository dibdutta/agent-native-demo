/**
 * Page prefixes signed-out visitors may open. Keep in sync with
 * `workspaceAppPublicPaths` in server/plugins/auth.ts (server-side gate).
 */
export const PUBLIC_PAGE_PREFIXES = ["/b"] as const;

export function isPublicPagePath(pathname: string) {
  return PUBLIC_PAGE_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}
