import { appPath } from "@agent-native/core/client/api-path";
import { useActionQuery } from "@agent-native/core/client/hooks";
import { useT } from "@agent-native/core/client/i18n";
import { ResourceStateBoundary } from "@agent-native/toolkit/craft";
import { IconAlertTriangle, IconCopy, IconExternalLink } from "@tabler/icons-react";
import { Link, NavLink, Outlet } from "react-router";
import { toast } from "sonner";

import { Onboarding } from "@/components/shop/Onboarding";
import type { ShopOverview } from "@/components/shop/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
              <div className="flex items-center gap-1">
                <Button asChild variant="ghost" size="sm" className="h-8 gap-1.5">
                  <a href={appPath(`/b/${overview.shop.slug}`)} target="_blank" rel="noopener noreferrer">
                    <IconExternalLink className="size-4" aria-hidden /> {t("shop.publicPage")}
                  </a>
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  aria-label={t("shop.copyLink")}
                  title={t("shop.copyLink")}
                  onClick={() => {
                    const url = new URL(appPath(`/b/${overview.shop.slug}`), window.location.origin).toString();
                    void navigator.clipboard.writeText(url).then(
                      () => toast.success(t("shop.linkCopied")),
                      () => toast.message(url),
                    );
                  }}
                >
                  <IconCopy className="size-4" aria-hidden />
                </Button>
              </div>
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
              <BookabilityWarning overview={overview} />
              <Outlet context={overview} />
            </div>
          </div>
        );
      }}
    </ResourceStateBoundary>
  );
}

/**
 * Customers can only book a service that an active stylist/bay offers.
 * Without this the public page and chat just show "no free times".
 */
function BookabilityWarning({ overview }: { overview: ShopOverview }) {
  const t = useT();
  const active = new Set(overview.resources.filter((r) => r.active).map((r) => r.id));
  const services = overview.services.filter((s) => s.active);
  const blocked = services.filter((s) => !s.resourceIds.some((id) => active.has(id)));
  if (!blocked.length) return null;
  const garage = overview.shop.vertical === "garage";
  const all = blocked.length === services.length;
  return (
    <div role="alert" className="mx-6 mt-4 flex items-start gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
      <IconAlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden />
      <div className="flex flex-col gap-1">
        <p className="font-medium">
          {all
            ? t(garage ? "shop.noBookingsGarage" : "shop.noBookingsSalon")
            : t("shop.someUnbookable", { services: blocked.map((s) => s.name).join(", ") })}
        </p>
        <p className="text-muted-foreground">{t(garage ? "shop.unbookableFixGarage" : "shop.unbookableFixSalon")}</p>
      </div>
      <Button asChild size="sm" variant="outline" className="ml-auto shrink-0">
        <Link to="/shop/setup#team">{t(garage ? "shop.manageBays" : "shop.manageStylists")}</Link>
      </Button>
    </div>
  );
}
