import { useActionMutation, useActionQuery } from "@agent-native/core/client/hooks";
import { useT } from "@agent-native/core/client/i18n";
import { ResourceStateBoundary, SafeDestructiveAction } from "@agent-native/toolkit/craft";
import { IconBrandWhatsapp, IconChevronLeft, IconChevronRight, IconPlus } from "@tabler/icons-react";
import { useMemo, useState } from "react";
import { useOutletContext, useSearchParams } from "react-router";
import { toast } from "sonner";

import { shopErrorMessage } from "@/lib/shop-errors";
import { NewBookingDialog } from "@/components/shop/NewBookingDialog";
import { type ShopOverview, shopTimeZone } from "@/components/shop/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { addDays, dayRange, formatDay, formatTime, todayIn } from "@/lib/shop-time";
import { cn } from "@/lib/utils";

type Appointment = {
  id: string;
  status: string;
  source: string;
  startsAt: string;
  endsAt: string;
  service: string;
  resource: string;
  customerName: string | null;
  customerPhone: string;
  vehicleReg: string | null;
  notes: string | null;
};

const STATUS_STYLE: Record<string, string> = {
  pending: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  held: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  confirmed: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  completed: "bg-muted text-muted-foreground",
  cancelled: "bg-muted text-muted-foreground line-through",
  no_show: "bg-red-500/15 text-red-700 dark:text-red-300",
  expired: "bg-muted text-muted-foreground",
};

function BookingsSkeleton() {
  return (
    <div className="grid gap-3 p-6 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: 6 }, (_, i) => (
        <Skeleton key={i} className="h-24" />
      ))}
    </div>
  );
}

export default function ShopBookings() {
  const t = useT();
  const overview = useOutletContext<ShopOverview>();
  const tz = shopTimeZone(overview);
  const [params, setParams] = useSearchParams();
  const date = params.get("date") ?? todayIn(tz);
  const range = useMemo(() => dayRange(date, tz), [date, tz]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const query = useActionQuery("list-appointments", range);

  const update = useActionMutation("update-appointment", {
    onSuccess: () => toast.success(t("shop.updated")),
    onError: (error) => toast.error(shopErrorMessage(error, t("shop.updateFailed"))),
  });

  const go = (d: string) => setParams((p) => (p.set("date", d), p), { replace: true });

  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-center gap-2 px-6 py-3">
        <Button variant="ghost" size="icon" aria-label={t("shop.previousDay")} onClick={() => go(addDays(date, -1))}>
          <IconChevronLeft className="size-4" />
        </Button>
        <span className="min-w-44 text-center text-sm font-medium tabular-nums">{formatDay(date)}</span>
        <Button variant="ghost" size="icon" aria-label={t("shop.nextDay")} onClick={() => go(addDays(date, 1))}>
          <IconChevronRight className="size-4" />
        </Button>
        {date !== todayIn(tz) && (
          <Button variant="outline" size="sm" onClick={() => go(todayIn(tz))}>
            {t("shop.today")}
          </Button>
        )}
        <Button className="ml-auto" size="sm" onClick={() => setDialogOpen(true)}>
          <IconPlus className="size-4" />
          {t("shop.newBooking")}
        </Button>
      </div>

      <ResourceStateBoundary
        data={query.data}
        isLoading={query.isPending}
        error={query.error}
        onRetry={() => void query.refetch()}
        skeleton={<BookingsSkeleton />}
        errorTitle={t("shop.loadFailed")}
        retryLabel={t("shop.retry")}
        isEmpty={(d) => d.appointments.length === 0}
        empty={{
          title: t("shop.noBookingsTitle"),
          description: t("shop.noBookingsBody"),
          actionLabel: t("shop.newBooking"),
          onAction: () => setDialogOpen(true),
        }}
      >
        {(data) => {
          const lanes = new Map<string, Appointment[]>();
          for (const r of overview.resources.filter((x) => x.active)) lanes.set(r.name, []);
          for (const a of data.appointments as Appointment[]) {
            lanes.set(a.resource, [...(lanes.get(a.resource) ?? []), a]);
          }
          return (
            <div className="grid gap-4 px-6 pb-6 [grid-template-columns:repeat(auto-fit,minmax(240px,1fr))]">
              {[...lanes.entries()].map(([lane, items]) => (
                <section key={lane} aria-label={lane} className="flex flex-col gap-2">
                  <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{lane}</h2>
                  {items.length === 0 && <div className="rounded-lg border border-dashed p-4" />}
                  {items.map((a) => {
                    const busy = update.isPending && update.variables?.id === a.id;
                    const active = a.status === "pending" || a.status === "confirmed";
                    return (
                      <article key={a.id} className={cn("flex flex-col gap-1.5 rounded-lg border p-3", busy && "opacity-60")}>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold tabular-nums">
                            {formatTime(a.startsAt, tz)}–{formatTime(a.endsAt, tz)}
                          </span>
                          {a.source === "whatsapp" && <IconBrandWhatsapp className="size-4 text-emerald-600" aria-label="WhatsApp" />}
                          <span className={cn("ml-auto rounded px-1.5 py-0.5 text-xs", STATUS_STYLE[a.status])}>{a.status.replace("_", "-")}</span>
                        </div>
                        <div className="text-sm">{a.service}</div>
                        <div className="text-sm text-muted-foreground">
                          {a.customerName ?? t("shop.walkIn")} · <span className="tabular-nums">{a.customerPhone}</span>
                        </div>
                        {a.vehicleReg && <Badge variant="outline" className="self-start font-mono">{a.vehicleReg}</Badge>}
                        {a.notes && <p className="text-xs text-muted-foreground">{a.notes}</p>}
                        {active && (
                          <div className="mt-1 flex flex-wrap gap-1.5">
                            {a.status === "pending" && (
                              <Button size="sm" disabled={busy} onClick={() => update.mutate({ id: a.id, change: "confirm" })}>
                                {t("shop.confirm")}
                              </Button>
                            )}
                            {a.status === "confirmed" && (
                              <>
                                <Button size="sm" variant="outline" disabled={busy} onClick={() => update.mutate({ id: a.id, change: "complete" })}>
                                  {t("shop.complete")}
                                </Button>
                                <Button size="sm" variant="ghost" disabled={busy} onClick={() => update.mutate({ id: a.id, change: "no_show" })}>
                                  {t("shop.noShow")}
                                </Button>
                              </>
                            )}
                            <SafeDestructiveAction
                              label={t("shop.cancel")}
                              confirmTitle={t("shop.cancelTitle")}
                              confirmDescription={t("shop.cancelBody")}
                              confirmLabel={t("shop.cancel")}
                              cancelLabel={t("shop.keep")}
                              disabled={busy}
                              onConfirm={() => update.mutateAsync({ id: a.id, change: "cancel" }).then(() => undefined)}
                            />
                          </div>
                        )}
                      </article>
                    );
                  })}
                </section>
              ))}
            </div>
          );
        }}
      </ResourceStateBoundary>

      <NewBookingDialog open={dialogOpen} onOpenChange={setDialogOpen} overview={overview} date={date} />
    </div>
  );
}
