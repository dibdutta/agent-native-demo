import { useActionMutation, useActionQuery } from "@agent-native/core/client/hooks";
import { useT } from "@agent-native/core/client/i18n";
import { ResourceStateBoundary, SafeDestructiveAction } from "@agent-native/toolkit/craft";
import { IconBrandWhatsapp, IconChevronLeft, IconChevronRight, IconPlus, IconWorld } from "@tabler/icons-react";
import { useMemo, useState } from "react";
import { useOutletContext, useSearchParams } from "react-router";
import { toast } from "sonner";

import { shopErrorMessage } from "@/lib/shop-errors";
import { AllBookings } from "@/components/shop/AllBookings";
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

const WEEK = 7;
const UPCOMING_DAYS = 30;

/** Local YYYY-MM-DD of an instant in the shop's time zone. */
function localDate(iso: string, timeZone: string) {
  return new Date(iso).toLocaleDateString("en-CA", { timeZone });
}

function shortDay(date: string) {
  const [y = 2000, m = 1, d = 1] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return {
    weekday: dt.toLocaleDateString("en-IN", { timeZone: "UTC", weekday: "short" }),
    day: dt.toLocaleDateString("en-IN", { timeZone: "UTC", day: "numeric", month: "short" }),
  };
}

function SourceIcon({ source }: { source: string }) {
  if (source === "whatsapp") return <IconBrandWhatsapp className="size-4 text-emerald-600" aria-label="WhatsApp" />;
  if (source === "web") return <IconWorld className="size-4 text-sky-600" aria-label="Booking page" />;
  return null;
}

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
  const today = todayIn(tz);
  // Everything still to happen in the next 30 days: drives the week strip
  // counts, the approval list and the "next booking" hint.
  const upcomingRange = useMemo(
    () => ({
      from: dayRange(today, tz).from,
      to: dayRange(addDays(today, UPCOMING_DAYS - 1), tz).to,
      status: ["pending", "confirmed"] as Array<"pending" | "confirmed">,
    }),
    [today, tz],
  );
  const upcoming = useActionQuery("list-appointments", upcomingRange);
  const upcomingList = (upcoming.data?.appointments ?? []) as Appointment[];
  const countByDay = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of upcomingList) {
      const d = localDate(a.startsAt, tz);
      m.set(d, (m.get(d) ?? 0) + 1);
    }
    return m;
  }, [upcomingList, tz]);
  const pending = upcomingList.filter((a) => a.status === "pending");
  const nextAfter = upcomingList.find((a) => localDate(a.startsAt, tz) > date);
  const weekStart = date >= today && date <= addDays(today, WEEK - 1) ? today : addDays(date, -3);
  const week = Array.from({ length: WEEK }, (_, i) => addDays(weekStart, i));
  const [showAllPending, setShowAllPending] = useState(false);

  const update = useActionMutation("update-appointment", {
    onSuccess: () => toast.success(t("shop.updated")),
    onError: (error) => toast.error(shopErrorMessage(error, t("shop.updateFailed"))),
  });

  const go = (d: string) =>
    setParams(
      (p) => {
        p.set("date", d);
        p.delete("view");
        return p;
      },
      { replace: true },
    );
  const view = params.get("view") === "list" ? "list" : "day";
  const setView = (v: "day" | "list") =>
    setParams(
      (p) => {
        if (v === "list") p.set("view", "list");
        else p.delete("view");
        return p;
      },
      { replace: true },
    );
  const viewToggle = (
    <div role="group" aria-label={t("shop.viewToggle")} className="flex rounded-md border p-0.5">
      {(["day", "list"] as const).map((v) => (
        <Button
          key={v}
          size="sm"
          variant={view === v ? "secondary" : "ghost"}
          className="h-7"
          aria-pressed={view === v}
          onClick={() => setView(v)}
        >
          {v === "day" ? t("shop.dayView") : t("shop.listView")}
        </Button>
      ))}
    </div>
  );

  if (view === "list") {
    return (
      <div className="flex flex-col">
        <div className="flex flex-wrap items-center gap-2 px-6 py-3">
          {viewToggle}
          <Button className="ml-auto" size="sm" onClick={() => setDialogOpen(true)}>
            <IconPlus className="size-4" />
            {t("shop.newBooking")}
          </Button>
        </div>
        <AllBookings overview={overview} onOpenDay={go} />
        <NewBookingDialog open={dialogOpen} onOpenChange={setDialogOpen} overview={overview} date={today} />
      </div>
    );
  }

  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-center gap-2 px-6 py-3">
        {viewToggle}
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

      <nav aria-label={t("shop.weekNav")} className="flex gap-1.5 overflow-x-auto px-6 pb-3">
        {week.map((d) => {
          const l = shortDay(d);
          const n = countByDay.get(d) ?? 0;
          const selected = d === date;
          return (
            <button
              key={d}
              type="button"
              onClick={() => go(d)}
              aria-current={selected ? "date" : undefined}
              aria-label={`${formatDay(d)}: ${t("shop.bookingCount", { count: n })}`}
              className={cn(
                "flex min-w-16 flex-col items-center rounded-md border px-2 py-1.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                selected ? "border-foreground bg-foreground text-background" : "hover:bg-accent",
              )}
            >
              <span className={selected ? "" : "text-muted-foreground"}>{d === today ? t("shop.today") : l.weekday}</span>
              <span className="font-medium">{l.day}</span>
              <span
                className={cn(
                  "mt-0.5 min-w-5 rounded-full px-1.5 text-[11px] font-semibold tabular-nums",
                  n === 0 ? "invisible" : selected ? "bg-background text-foreground" : "bg-primary text-primary-foreground",
                )}
              >
                {n}
              </span>
            </button>
          );
        })}
      </nav>

      {pending.length > 0 && (
        <section
          aria-labelledby="needs-approval"
          className="mx-6 mb-4 flex flex-col gap-2 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3"
        >
          <div className="flex flex-wrap items-baseline gap-x-2">
            <h2 id="needs-approval" className="text-sm font-semibold">
              {t("shop.needsApproval", { count: pending.length })}
            </h2>
            <p className="text-xs text-muted-foreground">{t("shop.needsApprovalHint")}</p>
          </div>
          <ul className="flex flex-col divide-y">
            {(showAllPending ? pending : pending.slice(0, 4)).map((a) => {
              const busy = update.isPending && update.variables?.id === a.id;
              const d = localDate(a.startsAt, tz);
              return (
                <li
                  key={a.id}
                  className={cn("flex flex-col gap-2 py-2 text-sm sm:flex-row sm:items-center sm:gap-3", busy && "opacity-60")}
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:items-center sm:gap-3">
                    <span className="flex items-center gap-1.5 whitespace-nowrap font-medium tabular-nums sm:w-44">
                      {shortDay(d).weekday} {shortDay(d).day}, {formatTime(a.startsAt, tz)}
                      <SourceIcon source={a.source} />
                    </span>
                    <span className="min-w-0 truncate text-muted-foreground sm:text-foreground">
                      {a.service} · {a.customerName ?? t("shop.walkIn")}
                      {a.vehicleReg ? <span className="font-mono text-muted-foreground"> · {a.vehicleReg}</span> : null}
                    </span>
                  </div>
                  <div className="flex gap-1.5">
                    <Button size="sm" disabled={busy} onClick={() => update.mutate({ id: a.id, change: "confirm" })}>
                      {t("shop.confirm")}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => go(d)}>
                      {t("shop.viewDay")}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
          {pending.length > 4 && (
            <Button variant="link" size="sm" className="self-start px-0" onClick={() => setShowAllPending((v) => !v)}>
              {showAllPending ? t("shop.showLess") : t("shop.showMore", { n: pending.length - 4 })}
            </Button>
          )}
        </section>
      )}

      <ResourceStateBoundary
        data={query.data}
        isLoading={query.isPending}
        error={query.error}
        onRetry={() => void query.refetch()}
        skeleton={<BookingsSkeleton />}
        errorTitle={t("shop.loadFailed")}
        retryLabel={t("shop.retry")}
        isEmpty={(d) => d.appointments.length === 0}
        empty={
          <div className="mx-6 flex flex-col items-center gap-2 rounded-lg border border-dashed px-4 py-8 text-center">
            <p className="text-sm font-medium">{t("shop.noBookingsTitle")}</p>
            {nextAfter ? (
              <Button variant="outline" size="sm" onClick={() => go(localDate(nextAfter.startsAt, tz))}>
                {t("shop.nextBooking", {
                  when: `${shortDay(localDate(nextAfter.startsAt, tz)).weekday} ${shortDay(localDate(nextAfter.startsAt, tz)).day}, ${formatTime(nextAfter.startsAt, tz)}`,
                })}
                <IconChevronRight className="size-4" />
              </Button>
            ) : (
              <p className="max-w-sm text-sm text-muted-foreground">{t("shop.noBookingsBody")}</p>
            )}
            <Button size="sm" variant={nextAfter ? "ghost" : "default"} onClick={() => setDialogOpen(true)}>
              {t("shop.newBooking")}
            </Button>
          </div>
        }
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
                          <SourceIcon source={a.source} />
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
