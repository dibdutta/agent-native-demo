import { useActionMutation, useActionQuery } from "@agent-native/core/client/hooks";
import { useT } from "@agent-native/core/client/i18n";
import { IconBrandWhatsapp, IconSearch, IconWorld } from "@tabler/icons-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { addDays, dayRange, formatDay, formatTime, todayIn } from "@/lib/shop-time";
import { shopErrorMessage } from "@/lib/shop-errors";
import { cn } from "@/lib/utils";

import { type ShopOverview, shopTimeZone } from "./types";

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

const RANGES = ["next30", "last30"] as const;
const STATUSES = ["all", "pending", "confirmed", "completed", "cancelled", "no_show"] as const;
type Range = (typeof RANGES)[number];
type StatusFilter = (typeof STATUSES)[number];

const STATUS_STYLE: Record<string, string> = {
  pending: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  confirmed: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  completed: "bg-muted text-muted-foreground",
  cancelled: "bg-muted text-muted-foreground line-through",
  no_show: "bg-red-500/15 text-red-700 dark:text-red-300",
  held: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  expired: "bg-muted text-muted-foreground",
};

const localDate = (iso: string, timeZone: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone });

/** Every booking at the shop in a 30-day window, filterable — the owner's full list. */
export function AllBookings({ overview, onOpenDay }: { overview: ShopOverview; onOpenDay: (date: string) => void }) {
  const t = useT();
  const tz = shopTimeZone(overview);
  const today = todayIn(tz);
  const [range, setRange] = useState<Range>("next30");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [search, setSearch] = useState("");

  const params = useMemo(
    () =>
      range === "next30"
        ? { from: dayRange(today, tz).from, to: dayRange(addDays(today, 29), tz).to }
        : { from: dayRange(addDays(today, -30), tz).from, to: dayRange(today, tz).from },
    [range, today, tz],
  );
  const query = useActionQuery("list-appointments", params);
  const update = useActionMutation("update-appointment", {
    onSuccess: () => toast.success(t("shop.updated")),
    onError: (error) => toast.error(shopErrorMessage(error, t("shop.updateFailed"))),
  });

  const all = (query.data?.appointments ?? []) as Appointment[];
  const counts = useMemo(() => {
    const c = new Map<string, number>();
    for (const a of all) c.set(a.status, (c.get(a.status) ?? 0) + 1);
    return c;
  }, [all]);
  const q = search.trim().toLowerCase();
  const rows = all
    .filter((a) => a.status !== "held" && a.status !== "expired")
    .filter((a) => status === "all" || a.status === status)
    .filter(
      (a) =>
        !q ||
        [a.customerName, a.customerPhone, a.vehicleReg, a.service, a.resource]
          .filter(Boolean)
          .some((v) => v!.toLowerCase().includes(q)),
    )
    .sort((a, b) => (range === "next30" ? 1 : -1) * a.startsAt.localeCompare(b.startsAt));

  const byDay = new Map<string, Appointment[]>();
  for (const a of rows) {
    const d = localDate(a.startsAt, tz);
    byDay.set(d, [...(byDay.get(d) ?? []), a]);
  }

  return (
    <div className="flex flex-col gap-3 px-6 pb-6">
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label={t("shop.listRange")} className="flex rounded-md border p-0.5">
          {RANGES.map((r) => (
            <Button
              key={r}
              size="sm"
              variant={range === r ? "secondary" : "ghost"}
              className="h-7"
              aria-pressed={range === r}
              onClick={() => setRange(r)}
            >
              {t(`shop.range.${r}`)}
            </Button>
          ))}
        </div>
        <div className="relative ml-auto w-full sm:w-64">
          <IconSearch className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("shop.searchBookings")}
            aria-label={t("shop.searchBookings")}
            className="pl-8"
          />
        </div>
      </div>
      <div role="group" aria-label={t("shop.statusFilter")} className="flex flex-wrap gap-1.5">
        {STATUSES.map((s) => {
          const n = s === "all" ? all.filter((a) => a.status !== "held" && a.status !== "expired").length : (counts.get(s) ?? 0);
          return (
            <Button
              key={s}
              size="sm"
              variant={status === s ? "default" : "outline"}
              className="h-7 rounded-full"
              aria-pressed={status === s}
              onClick={() => setStatus(s)}
            >
              {t(`shop.statusLabel.${s}`)} <span className="tabular-nums opacity-70">{n}</span>
            </Button>
          );
        })}
      </div>

      {query.isPending ? (
        <div className="flex flex-col gap-2">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-12" />
          ))}
        </div>
      ) : query.isError ? (
        <p className="text-sm text-destructive">{shopErrorMessage(query.error, t("shop.loadFailed"))}</p>
      ) : rows.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">{t("shop.noMatches")}</p>
      ) : (
        <div className="flex flex-col gap-4">
          {[...byDay.entries()].map(([day, items]) => (
            <section key={day} aria-labelledby={`day-${day}`} className="flex flex-col">
              <h3 id={`day-${day}`} className="mb-1 flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {formatDay(day)}
                <Button variant="link" size="sm" className="h-auto p-0 text-xs normal-case" onClick={() => onOpenDay(day)}>
                  {t("shop.viewDay")}
                </Button>
              </h3>
              <ul className="divide-y rounded-lg border">
                {items.map((a) => {
                  const busy = update.isPending && update.variables?.id === a.id;
                  return (
                    <li
                      key={a.id}
                      className={cn("flex flex-col gap-1 px-3 py-2 text-sm sm:flex-row sm:items-center sm:gap-3", busy && "opacity-60")}
                    >
                      <span className="w-32 shrink-0 font-medium tabular-nums">
                        {formatTime(a.startsAt, tz)}–{formatTime(a.endsAt, tz)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5">
                          {a.source === "whatsapp" ? (
                            <IconBrandWhatsapp className="size-4 text-emerald-600" aria-label="WhatsApp" />
                          ) : a.source === "web" ? (
                            <IconWorld className="size-4 text-sky-600" aria-label={t("shop.fromBookingPage")} />
                          ) : null}
                          <span className="truncate">
                            {a.customerName ?? t("shop.walkIn")} · <span className="tabular-nums text-muted-foreground">{a.customerPhone}</span>
                          </span>
                        </span>
                        <span className="block truncate text-muted-foreground">
                          {a.service} · {a.resource}
                          {a.vehicleReg ? <span className="font-mono"> · {a.vehicleReg}</span> : null}
                        </span>
                      </span>
                      <span className={cn("self-start rounded px-1.5 py-0.5 text-xs sm:self-center", STATUS_STYLE[a.status])}>
                        {t(`shop.statusLabel.${a.status}`)}
                      </span>
                      {a.status === "pending" ? (
                        <Button size="sm" disabled={busy} onClick={() => update.mutate({ id: a.id, change: "confirm" })}>
                          {t("shop.confirm")}
                        </Button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
