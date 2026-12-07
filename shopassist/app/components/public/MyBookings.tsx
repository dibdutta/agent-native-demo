import { useT } from "@agent-native/core/client/i18n";
import { IconCopy, IconLock } from "@tabler/icons-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";

import {
  type MyBooking,
  type MyBookings as MyBookingsData,
  type PublicShop,
  PublicApiError,
  getAccessToken,
  privateLink,
  publicApi,
  setAccessToken,
} from "./api";

/** The private-link token stored for this shop, kept in sync across components. */
export function useAccessToken(slug: string) {
  const [token, setToken] = useState<string | null>(null);
  useEffect(() => {
    setToken(getAccessToken(slug));
    const onChange = (e: Event) => {
      if ((e as CustomEvent<string>).detail === slug) setToken(getAccessToken(slug));
    };
    window.addEventListener("shopassist-access", onChange);
    return () => window.removeEventListener("shopassist-access", onChange);
  }, [slug]);
  return token;
}

export function CopyPrivateLink({ slug, token, label }: { slug: string; token: string; label?: string }) {
  const t = useT();
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={() => {
        const url = privateLink(slug, token);
        void navigator.clipboard.writeText(url).then(
          () => toast.success(t("publicShop.linkCopied")),
          () => toast.message(url),
        );
      }}
    >
      <IconCopy className="size-4" aria-hidden /> {label ?? t("publicShop.copyMyLink")}
    </Button>
  );
}

const STATUS_STYLE: Record<string, string> = {
  pending: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  confirmed: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  completed: "bg-muted text-muted-foreground",
  cancelled: "bg-muted text-muted-foreground",
  no_show: "bg-red-500/15 text-red-700 dark:text-red-300",
};

function BookingRow({
  b,
  cutoffHours,
  onCancel,
  cancelling,
}: {
  b: MyBooking;
  cutoffHours: number;
  onCancel?: (id: string) => Promise<void>;
  cancelling?: boolean;
}) {
  const t = useT();
  const active = b.status === "pending" || b.status === "confirmed";
  return (
    <li className="flex flex-col gap-1 rounded-lg border p-3 text-sm">
      <div className="flex items-center gap-2">
        <span className="font-medium">{b.when}</span>
        <span className={`ml-auto rounded px-1.5 py-0.5 text-xs ${STATUS_STYLE[b.status] ?? ""}`}>
          {t(`publicShop.status.${b.status}`)}
        </span>
      </div>
      <span>
        {b.service} · {b.with}
        {b.vehicle ? <span className="font-mono text-muted-foreground"> · {b.vehicle}</span> : null}
      </span>
      <span className="text-xs text-muted-foreground">
        {t("publicShop.reference")}: <span className="font-mono">{b.reference}</span>
      </span>
      {onCancel && b.canCancel ? (
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="outline" size="sm" className="mt-1 self-start text-destructive" disabled={cancelling}>
              {t("publicShop.cancelBooking")}
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t("publicShop.cancelTitle")}</AlertDialogTitle>
              <AlertDialogDescription>
                {b.service} · {b.when}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t("publicShop.keepBooking")}</AlertDialogCancel>
              <AlertDialogAction onClick={() => void onCancel(b.id)}>{t("publicShop.cancelBooking")}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : active && onCancel ? (
        <span className="text-xs text-muted-foreground">{t("publicShop.tooLateToCancel", { hours: cutoffHours })}</span>
      ) : null}
    </li>
  );
}

export function MyBookings({ shop }: { shop: PublicShop }) {
  const t = useT();
  const qc = useQueryClient();
  const token = useAccessToken(shop.slug);
  const [cancelling, setCancelling] = useState(false);
  const key = ["public-my-bookings", shop.slug, token];
  const mine = useQuery({
    queryKey: key,
    enabled: Boolean(token),
    queryFn: () => publicApi<MyBookingsData>(shop.slug, "/my-bookings", { token }),
    retry: (n, err) => !(err instanceof PublicApiError && err.status === 401) && n < 2,
  });

  useEffect(() => {
    // A revoked or expired link: forget it so the page stops sending it.
    if (mine.error instanceof PublicApiError && mine.error.status === 401) setAccessToken(shop.slug, null);
  }, [mine.error, shop.slug]);

  if (!token) {
    return (
      <div className="flex flex-col gap-2 rounded-lg border border-dashed p-6 text-sm">
        <h3 className="flex items-center gap-2 font-semibold">
          <IconLock className="size-4 text-muted-foreground" aria-hidden /> {t("publicShop.myBookingsTitle")}
        </h3>
        <p className="text-muted-foreground">{t("publicShop.myBookingsEmptyBody")}</p>
      </div>
    );
  }
  if (mine.isPending) return <p className="text-sm text-muted-foreground">{t("publicShop.loading")}</p>;
  if (mine.isError) return <p className="text-sm text-destructive">{(mine.error as Error).message}</p>;

  const data = mine.data;
  const cancel = async (id: string) => {
    setCancelling(true);
    try {
      const next = await publicApi<MyBookingsData>(shop.slug, "/my-bookings/cancel", {
        method: "POST",
        body: { id },
        token,
      });
      qc.setQueryData(key, next);
      void qc.invalidateQueries({ queryKey: ["public-slots", shop.slug] });
      toast.success(t("publicShop.cancelled"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <IconLock className="size-4 text-muted-foreground" aria-hidden />
        <span>
          {t("publicShop.signedInAs", { name: data.customer.name ?? "", phone: data.customer.phone })}
        </span>
      </div>
      <section aria-labelledby="mine-upcoming" className="flex flex-col gap-2">
        <h3 id="mine-upcoming" className="text-sm font-semibold">
          {t("publicShop.upcoming")}
        </h3>
        {data.upcoming.length ? (
          <ul className="flex flex-col gap-2">
            {data.upcoming.map((b) => (
              <BookingRow key={b.id} b={b} cutoffHours={data.cancelCutoffHours} onCancel={cancel} cancelling={cancelling} />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{t("publicShop.noUpcoming")}</p>
        )}
      </section>
      {data.past.length ? (
        <details className="text-sm">
          <summary className="cursor-pointer font-semibold">{t("publicShop.past", { count: data.past.length })}</summary>
          <ul className="mt-2 flex flex-col gap-2">
            {data.past.map((b) => (
              <BookingRow key={b.id} b={b} cutoffHours={data.cancelCutoffHours} />
            ))}
          </ul>
        </details>
      ) : null}
      <div className="flex flex-wrap items-center gap-2 border-t pt-3">
        <CopyPrivateLink slug={shop.slug} token={token} />
        <Button type="button" variant="ghost" size="sm" onClick={() => setAccessToken(shop.slug, null)}>
          {t("publicShop.forgetDevice")}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{t("publicShop.privateLinkHint")}</p>
    </div>
  );
}
