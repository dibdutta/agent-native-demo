import { useActionQuery } from "@agent-native/core/client/hooks";
import { useT } from "@agent-native/core/client/i18n";
import { ResourceStateBoundary } from "@agent-native/toolkit/craft";
import { NavLink, Outlet } from "react-router";

import { Onboarding } from "@/components/shop/Onboarding";
import type { ShopOverview } from "@/components/shop/types";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

function LayoutSkeleton() {
  return (
    <div className="flex flex-col gap-4 p-6">
      <Skeleton className="h-6 w-56" />
      <Skeleton className="h-9 w-48" />
      <Skeleton className="h-40 w-full" />
    </div>
  );
}

export default function ShopLayout() {
  const t = useT();
  const query = useActionQuery("get-shop", {});
  const tab = ({ isActive }: { isActive: boolean }) =>
    cn(
      "rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
      isActive ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
    );

  return (
    <ResourceStateBoundary
      data={query.data}
      isLoading={query.isPending}
      error={query.error}
      onRetry={() => void query.refetch()}
      skeleton={<LayoutSkeleton />}
      empty={<Onboarding />}
      isEmpty={(d) => !d.shop}
      className="h-full"
    >
      {(data) => {
        const overview = data as ShopOverview;
        return (
          <div className="flex h-full min-h-0 flex-col">
            <header className="flex flex-wrap items-center gap-3 border-b px-6 py-3">
              <span className="font-semibold">{overview.shop.name}</span>
              <Badge variant="secondary" title={t("shop.code")}>
                {overview.shop.shopCode}
              </Badge>
              <nav className="ml-auto flex gap-1">
                <NavLink to="/shop" end className={tab}>
                  {t("shop.bookingsTab")}
                </NavLink>
                <NavLink to="/shop/setup" className={tab}>
                  {t("shop.setupTab")}
                </NavLink>
              </nav>
            </header>
            <div className="min-h-0 flex-1 overflow-auto">
              <Outlet context={overview} />
            </div>
          </div>
        );
      }}
    </ResourceStateBoundary>
  );
}
