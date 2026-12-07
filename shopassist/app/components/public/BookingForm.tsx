import { useT } from "@agent-native/core/client/i18n";
import { IconCircleCheck } from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { addDays } from "@/lib/shop-time";

import { type BookingSummary, type PublicShop, type Slot, PublicApiError, contactHref, publicApi, setAccessToken } from "./api";
import { CopyPrivateLink, useAccessToken } from "./MyBookings";

const ANY = "any";
const DAY_CHIPS = 7;

function chipLabel(date: string) {
  const [y = 2000, m = 1, d = 1] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return {
    weekday: dt.toLocaleDateString("en-IN", { timeZone: "UTC", weekday: "short" }),
    day: dt.toLocaleDateString("en-IN", { timeZone: "UTC", day: "numeric", month: "short" }),
  };
}

function rupees(n: number) {
  return `₹${n.toLocaleString("en-IN")}`;
}

export function BookingConfirmation({
  shop,
  booking,
  onAnother,
  onShowMine,
}: {
  shop: PublicShop;
  booking: BookingSummary;
  onAnother?: (() => void) | undefined;
  onShowMine?: (() => void) | undefined;
}) {
  const t = useT();
  const token = useAccessToken(shop.slug);
  const confirmed = booking.status === "confirmed";
  return (
    <div role="status" className="flex flex-col gap-3 rounded-lg border border-emerald-600/30 bg-emerald-50 p-4 dark:bg-emerald-950/30">
      <div className="flex items-center gap-2">
        <IconCircleCheck className="size-5 text-emerald-700 dark:text-emerald-400" aria-hidden />
        <h3 className="font-semibold">{confirmed ? t("publicShop.bookedTitle") : t("publicShop.requestedTitle")}</h3>
      </div>
      <p className="text-sm">
        {booking.service} · {booking.with}
        <br />
        {confirmed
          ? t("publicShop.bookedBody", { when: booking.when })
          : t("publicShop.requestedBody", { shop: shop.name, when: booking.when })}
      </p>
      <p className="text-sm">
        <span className="text-muted-foreground">{t("publicShop.reference")}: </span>
        <span className="font-mono font-semibold tracking-wider">{booking.reference}</span>
      </p>
      {token ? (
        <div className="flex flex-col gap-1.5 rounded-md bg-background/70 p-3">
          <p className="text-sm font-medium">{t("publicShop.saveLinkTitle")}</p>
          <p className="text-xs text-muted-foreground">{t("publicShop.saveLinkBody")}</p>
          <div className="flex flex-wrap gap-2">
            <CopyPrivateLink slug={shop.slug} token={token} />
            {onShowMine ? (
              <Button variant="ghost" size="sm" onClick={onShowMine}>
                {t("publicShop.seeMyBookings")}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
      {onAnother ? (
        <Button variant="outline" size="sm" className="self-start" onClick={onAnother}>
          {t("publicShop.bookAnother")}
        </Button>
      ) : null}
    </div>
  );
}

export function BookingForm({ shop, onShowMine }: { shop: PublicShop; onShowMine?: (() => void) | undefined }) {
  const t = useT();
  const isGarage = shop.booking.needsVehicle;
  const [serviceId, setServiceId] = useState<string | null>(
    shop.services.find((s) => s.resourceIds.length)?.id ?? null,
  );
  const [resourceId, setResourceId] = useState<string>(ANY);
  const [date, setDate] = useState(shop.booking.today);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [reg, setReg] = useState("");
  const [makeModel, setMakeModel] = useState("");
  const [notes, setNotes] = useState("");
  const [website, setWebsite] = useState(""); // honeypot
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<PublicApiError | null>(null);
  const [booked, setBooked] = useState<BookingSummary | null>(null);

  const service = shop.services.find((s) => s.id === serviceId) ?? null;
  const resources = shop.resources.filter((r) => service?.resourceIds.includes(r.id));

  const openDays = useMemo(() => {
    const days: string[] = [];
    for (let i = 0; days.length < DAY_CHIPS && i < 31; i++) {
      const d = addDays(shop.booking.today, i);
      if (d > shop.booking.lastDate) break;
      const weekday = new Date(`${d}T12:00:00Z`).getUTCDay();
      if (shop.hours.find((h) => h.weekday === weekday)?.spans.length) days.push(d);
    }
    return days;
  }, [shop]);

  const slots = useQuery({
    queryKey: ["public-slots", shop.slug, serviceId, resourceId, date],
    enabled: Boolean(serviceId && date),
    queryFn: () => {
      const q = new URLSearchParams({ serviceId: serviceId!, date });
      if (resourceId !== ANY) q.set("resourceId", resourceId);
      return publicApi<{ slots: Slot[]; note?: string }>(shop.slug, `/slots?${q}`);
    },
    staleTime: 15_000,
  });

  const reset = () => {
    setBooked(null);
    setSlot(null);
    setError(null);
  };

  if (!shop.booking.online) return <OfflineNotice shop={shop} />;
  if (booked) return <BookingConfirmation shop={shop} booking={booked} onAnother={reset} onShowMine={onShowMine} />;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!service || !slot) return;
    setSubmitting(true);
    setError(null);
    const [make, ...model] = makeModel.trim().split(/\s+/);
    try {
      const res = await publicApi<{ ok: boolean; booking?: BookingSummary; accessToken?: string }>(shop.slug, "/bookings", {
        method: "POST",
        body: {
          serviceId: service.id,
          startsAt: slot.startsAt,
          ...(resourceId !== ANY ? { resourceId } : {}),
          name: name.trim(),
          phone: phone.trim(),
          ...(isGarage && reg.trim()
            ? {
                vehicle: {
                  regNumber: reg.trim(),
                  ...(make ? { make } : {}),
                  ...(model.length ? { model: model.join(" ") } : {}),
                },
              }
            : {}),
          ...(notes.trim() ? { notes: notes.trim() } : {}),
          ...(website ? { website } : {}),
        },
      });
      if (res.accessToken) setAccessToken(shop.slug, res.accessToken);
      if (res.booking) setBooked(res.booking);
    } catch (err) {
      const apiErr = err instanceof PublicApiError ? err : new PublicApiError(String(err), 0);
      setError(apiErr);
      if (apiErr.status === 409) {
        setSlot(null);
        void slots.refetch();
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form className="flex flex-col gap-6" onSubmit={submit}>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-semibold">{t("publicShop.step1")}</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {shop.services.map((s) => {
            const selected = s.id === serviceId;
            const bookable = s.resourceIds.length > 0;
            return (
              <label
                key={s.id}
                className={`flex flex-col gap-0.5 rounded-lg border p-3 text-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring ${
                  !bookable
                    ? "cursor-not-allowed opacity-60"
                    : selected
                      ? "cursor-pointer border-foreground bg-accent"
                      : "cursor-pointer hover:bg-accent/50"
                }`}
              >
                <input
                  type="radio"
                  name="service"
                  value={s.id}
                  disabled={!bookable}
                  checked={selected}
                  onChange={() => {
                    setServiceId(s.id);
                    setResourceId(ANY);
                    setSlot(null);
                  }}
                  className="sr-only"
                />
                <span className="font-medium">{s.name}</span>
                <span className="text-muted-foreground">
                  {t("publicShop.minutes", { n: s.durationMin })} ·{" "}
                  {s.priceRupees === null
                    ? t("publicShop.onInspection")
                    : s.priceRupees === 0
                      ? t("publicShop.free")
                      : rupees(s.priceRupees)}
                </span>
                {bookable ? null : <span className="text-xs text-muted-foreground">{t("publicShop.callToBook")}</span>}
              </label>
            );
          })}
        </div>
      </fieldset>

      {resources.length > 1 ? (
        <div className="flex flex-col gap-2">
          <Label htmlFor="pb-resource" className="text-sm font-semibold">
            {isGarage ? t("publicShop.step2Garage") : t("publicShop.step2Salon")}
          </Label>
          <Select
            value={resourceId}
            onValueChange={(v) => {
              setResourceId(v);
              setSlot(null);
            }}
          >
            <SelectTrigger id="pb-resource" className="sm:max-w-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ANY}>{t("publicShop.anyone")}</SelectItem>
              {resources.map((r) => (
                <SelectItem key={r.id} value={r.id}>
                  {r.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-semibold">{t("publicShop.step3")}</legend>
        <div className="flex flex-wrap gap-2">
          {openDays.map((d) => {
            const l = chipLabel(d);
            const selected = d === date;
            return (
              <Button
                key={d}
                type="button"
                variant={selected ? "default" : "outline"}
                className="h-auto min-w-16 flex-col gap-0 py-1.5"
                aria-pressed={selected}
                onClick={() => {
                  setDate(d);
                  setSlot(null);
                }}
              >
                <span className="text-xs font-normal">{d === shop.booking.today ? t("publicShop.today") : l.weekday}</span>
                <span>{l.day}</span>
              </Button>
            );
          })}
        </div>
        <div className="flex items-center gap-2">
          <Label htmlFor="pb-date" className="text-xs text-muted-foreground">
            {t("publicShop.otherDate")}
          </Label>
          <Input
            id="pb-date"
            type="date"
            className="w-auto"
            min={shop.booking.today}
            max={shop.booking.lastDate}
            value={date}
            onChange={(e) => {
              if (e.target.value) {
                setDate(e.target.value);
                setSlot(null);
              }
            }}
          />
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-semibold">{t("publicShop.step4")}</legend>
        {slots.isPending ? (
          <p className="text-sm text-muted-foreground">{t("publicShop.loadingTimes")}</p>
        ) : slots.isError ? (
          <p className="text-sm text-destructive">{(slots.error as Error).message}</p>
        ) : slots.data.slots.length === 0 ? (
          <p className="text-sm text-muted-foreground">{slots.data.note ?? t("publicShop.noTimes")}</p>
        ) : (
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {slots.data.slots.map((s) => {
              const selected = slot?.startsAt === s.startsAt;
              return (
                <Button
                  key={s.startsAt}
                  type="button"
                  variant={selected ? "default" : "outline"}
                  aria-pressed={selected}
                  onClick={() => setSlot(s)}
                >
                  {s.label}
                </Button>
              );
            })}
          </div>
        )}
      </fieldset>

      {slot ? (
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-2 text-sm font-semibold">{t("publicShop.step5")}</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="pb-name">{t("publicShop.name")}</Label>
              <Input id="pb-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required minLength={2} maxLength={80} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="pb-phone">{t("publicShop.mobile")}</Label>
              <Input
                id="pb-phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                placeholder="98765 43210"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                required
                maxLength={20}
                aria-invalid={error?.field === "phone" || undefined}
              />
            </div>
            {isGarage ? (
              <>
                <div className="grid gap-1.5">
                  <Label htmlFor="pb-reg">{t("publicShop.regNumber")}</Label>
                  <Input
                    id="pb-reg"
                    placeholder="MH12AB1234"
                    value={reg}
                    onChange={(e) => setReg(e.target.value.toUpperCase())}
                    required
                    maxLength={16}
                    autoCapitalize="characters"
                    aria-invalid={error?.field === "regNumber" || undefined}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="pb-make">{t("publicShop.makeModel")}</Label>
                  <Input id="pb-make" placeholder="Maruti Swift" value={makeModel} onChange={(e) => setMakeModel(e.target.value)} maxLength={80} />
                </div>
              </>
            ) : null}
            <div className="grid gap-1.5 sm:col-span-2">
              <Label htmlFor="pb-notes">{isGarage ? t("publicShop.notesGarage") : t("publicShop.notes")}</Label>
              <Input id="pb-notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={300} />
            </div>
            {/* Honeypot: invisible to people and screen readers; bots fill it in. */}
            <div aria-hidden className="absolute left-[-9999px] h-0 w-0 overflow-hidden">
              <label>
                Website
                <input tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
              </label>
            </div>
          </div>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error.message}
            </p>
          ) : null}
          <Button type="submit" size="lg" className="self-stretch sm:self-start" disabled={submitting}>
            {submitting ? t("publicShop.booking") : t("publicShop.book", { time: `${chipLabel(date).day}, ${slot.label}` })}
          </Button>
          <p className="text-xs text-muted-foreground">{t("publicShop.privacy", { shop: shop.name })}</p>
        </fieldset>
      ) : error ? (
        <p role="alert" className="text-sm text-destructive">
          {error.message}
        </p>
      ) : null}
    </form>
  );
}

/** Shown instead of the form when no stylist/bay takes online bookings. */
function OfflineNotice({ shop }: { shop: PublicShop }) {
  const t = useT();
  const reachable = shop.contacts.filter((c) => c.kind === "phone" || c.kind === "whatsapp");
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-dashed p-6 text-sm">
      <h3 className="font-semibold">{t("publicShop.offlineTitle")}</h3>
      <p className="text-muted-foreground">{t("publicShop.offlineBody")}</p>
      {reachable.length ? (
        <div className="flex flex-wrap gap-2">
          {reachable.map((c) => {
            const href = contactHref(c.kind, c.value);
            return href ? (
              <Button key={`${c.kind}-${c.value}`} variant="outline" size="sm" asChild>
                <a href={href} target={c.kind === "whatsapp" ? "_blank" : undefined} rel="noreferrer">
                  {c.kind === "whatsapp" ? t("publicShop.whatsappShop") : t("publicShop.callShop")} · {c.value}
                </a>
              </Button>
            ) : null;
          })}
        </div>
      ) : null}
    </div>
  );
}
