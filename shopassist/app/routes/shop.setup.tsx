import { useActionMutation } from "@agent-native/core/client/hooks";
import { useT } from "@agent-native/core/client/i18n";
import { SafeDestructiveAction } from "@agent-native/toolkit/craft";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import { type ReactNode, useEffect, useState } from "react";
import { useLocation, useOutletContext } from "react-router";
import { toast } from "sonner";

import { shopErrorMessage } from "@/lib/shop-errors";
import { type ShopOverview, shopTimeZone } from "@/components/shop/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { addDays, formatDateTime, localToIso, todayIn, WEEKDAYS } from "@/lib/shop-time";

function Section({ title, children, aside, id }: { title: string; children: ReactNode; aside?: ReactNode; id?: string }) {
  return (
    <section id={id} className="flex scroll-mt-4 flex-col gap-3 border-b px-6 py-5 last:border-b-0">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-semibold">{title}</h2>
        <div className="ml-auto">{aside}</div>
      </div>
      {children}
    </section>
  );
}

function useSave<N extends "update-shop" | "save-service" | "save-staff-or-bay" | "set-hours" | "block-time" | "unblock-time">(
  name: N,
) {
  const t = useT();
  return useActionMutation(name, {
    onSuccess: () => toast.success(t("shop.saved")),
    onError: (error) => toast.error(shopErrorMessage(error, t("shop.saveFailed"))),
  });
}

// ---------------------------------------------------------------- profile

function ProfileSection({ o }: { o: ShopOverview }) {
  const t = useT();
  const save = useSave("update-shop");
  const [name, setName] = useState(o.shop.name);
  const [description, setDescription] = useState(o.shop.description ?? "");
  const [address, setAddress] = useState(o.locations[0]?.address ?? "");
  const [city, setCity] = useState(o.locations[0]?.city ?? "");
  const [pincode, setPincode] = useState(o.locations[0]?.pincode ?? "");
  const [mapUrl, setMapUrl] = useState(o.locations[0]?.mapUrl ?? "");
  return (
    <Section title={t("shop.profile")}>
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({
            profile: { name: name.trim(), description: description.trim() || null },
            location: {
              address: address.trim() || null,
              city: city.trim() || null,
              pincode: pincode.trim() || null,
              mapUrl: mapUrl.trim() || null,
            },
          });
        }}
      >
        <div className="grid gap-1.5">
          <Label htmlFor="p-name">{t("shop.shopName")}</Label>
          <Input id="p-name" value={name} onChange={(e) => setName(e.target.value)} minLength={2} maxLength={80} required />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="p-city">{t("shop.city")}</Label>
          <Input id="p-city" value={city} onChange={(e) => setCity(e.target.value)} maxLength={60} />
        </div>
        <div className="grid gap-1.5 sm:col-span-2">
          <Label htmlFor="p-address">{t("shop.address")}</Label>
          <Input id="p-address" value={address} onChange={(e) => setAddress(e.target.value)} maxLength={200} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="p-pincode">{t("shop.pincode")}</Label>
          <Input
            id="p-pincode"
            value={pincode}
            onChange={(e) => setPincode(e.target.value)}
            inputMode="numeric"
            pattern="[1-9][0-9]{5}"
            maxLength={6}
            placeholder="411026"
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="p-map">{t("shop.mapUrl")}</Label>
          <Input
            id="p-map"
            type="url"
            value={mapUrl}
            onChange={(e) => setMapUrl(e.target.value)}
            maxLength={500}
            placeholder="https://maps.app.goo.gl/…"
          />
          <span className="text-xs text-muted-foreground">{t("shop.mapUrlHint")}</span>
        </div>
        <div className="grid gap-1.5 sm:col-span-2">
          <Label htmlFor="p-desc">{t("shop.description")}</Label>
          <Input id="p-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} />
        </div>
        <Button type="submit" size="sm" className="justify-self-start" disabled={save.isPending}>
          {save.isPending ? t("shop.saving") : t("shop.save")}
        </Button>
      </form>
    </Section>
  );
}

// ---------------------------------------------------------------- contacts

type ContactKind = ShopOverview["contacts"][number]["kind"];
const CONTACT_KINDS: ContactKind[] = ["phone", "whatsapp", "email", "website", "instagram"];
const CONTACT_PLACEHOLDER: Record<ContactKind, string> = {
  phone: "98000 00001 or 020 2712 3456",
  whatsapp: "98000 00001",
  email: "hello@myshop.in",
  website: "myshop.in",
  instagram: "@myshop",
};
type ContactRow = { key: string; kind: ContactKind; value: string; label: string };
let contactKey = 0;
const toRows = (o: ShopOverview): ContactRow[] =>
  o.contacts.map((c) => ({ key: c.id, kind: c.kind, value: c.value, label: c.label ?? "" }));

function ContactsSection({ o }: { o: ShopOverview }) {
  const t = useT();
  const save = useSave("update-shop");
  const [rows, setRows] = useState<ContactRow[]>(() => toRows(o));
  // After a save, show the normalised values the server stored (e.g. +91…).
  useEffect(() => setRows(toRows(o)), [o.contacts]); // eslint-disable-line react-hooks/exhaustive-deps
  const update = (key: string, patch: Partial<ContactRow>) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const add = () =>
    setRows((rs) => [
      ...rs,
      { key: `new-${++contactKey}`, kind: rs.some((r) => r.kind === "phone") ? "whatsapp" : "phone", value: "", label: "" },
    ]);
  return (
    <Section
      title={t("shop.contacts")}
      aside={
        <Button type="button" variant="ghost" size="sm" onClick={add} disabled={rows.length >= 20}>
          <IconPlus className="size-4" /> {t("shop.addContact")}
        </Button>
      }
    >
      <p className="text-xs text-muted-foreground">{t("shop.contactsHint")}</p>
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({
            contacts: rows
              .filter((r) => r.value.trim())
              .map((r) => ({ kind: r.kind, value: r.value.trim(), ...(r.label.trim() ? { label: r.label.trim() } : {}) })),
          });
        }}
      >
        {rows.length === 0 ? (
          <p className="rounded-md border border-dashed px-3 py-4 text-center text-sm text-muted-foreground">
            {t("shop.noContacts")}
          </p>
        ) : (
          rows.map((r, i) => (
            <div key={r.key} className="grid grid-cols-[8.5rem_1fr_auto] gap-2 sm:grid-cols-[9rem_1fr_10rem_auto]">
              <Select value={r.kind} onValueChange={(v) => update(r.key, { kind: v as ContactKind })}>
                <SelectTrigger aria-label={t("shop.contactType")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CONTACT_KINDS.map((k) => (
                    <SelectItem key={k} value={k}>
                      {t(`shop.contactKind.${k}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Input
                aria-label={t("shop.contactValue", { n: i + 1 })}
                value={r.value}
                onChange={(e) => update(r.key, { value: e.target.value })}
                placeholder={CONTACT_PLACEHOLDER[r.kind]}
                maxLength={200}
                inputMode={r.kind === "phone" || r.kind === "whatsapp" ? "tel" : r.kind === "email" ? "email" : "text"}
              />
              <Input
                aria-label={t("shop.contactLabel", { n: i + 1 })}
                className="col-span-2 sm:col-span-1 sm:col-start-3 max-sm:order-last"
                value={r.label}
                onChange={(e) => update(r.key, { label: e.target.value })}
                placeholder={t("shop.contactLabelPlaceholder")}
                maxLength={60}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t("shop.removeContact")}
                onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
              >
                <IconTrash className="size-4" />
              </Button>
            </div>
          ))
        )}
        <Button type="submit" size="sm" className="self-start" disabled={save.isPending}>
          {save.isPending ? t("shop.saving") : t("shop.save")}
        </Button>
      </form>
    </Section>
  );
}

// ---------------------------------------------------------------- rules

function RulesSection({ o }: { o: ShopOverview }) {
  const t = useT();
  const save = useSave("update-shop");
  const p = o.preferences;
  const [autoConfirm, setAutoConfirm] = useState(p.autoConfirm);
  const [noticeH, setNoticeH] = useState(String(p.minNoticeMin / 60));
  const [interval, setInterval] = useState(String(p.slotIntervalMin));
  const [advance, setAdvance] = useState(String(p.maxAdvanceDays));
  const [cutoffH, setCutoffH] = useState(String(p.cancelCutoffMin / 60));
  const num = (v: string, f = 1) => Math.round(Number(v) * f);
  return (
    <Section title={t("shop.rules")}>
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({
            preferences: {
              autoConfirm,
              minNoticeMin: num(noticeH, 60),
              slotIntervalMin: num(interval),
              maxAdvanceDays: num(advance),
              cancelCutoffMin: num(cutoffH, 60),
            },
          });
        }}
      >
        <label className="flex items-center gap-3 sm:col-span-2">
          <Switch checked={autoConfirm} onCheckedChange={setAutoConfirm} />
          <span className="text-sm">
            {t("shop.autoConfirm")}
            <span className="block text-xs text-muted-foreground">{t("shop.autoConfirmHint")}</span>
          </span>
        </label>
        {(
          [
            ["r-notice", t("shop.minNotice"), noticeH, setNoticeH, 0, 168, 0.5],
            ["r-interval", t("shop.slotInterval"), interval, setInterval, 5, 240, 5],
            ["r-advance", t("shop.maxAdvance"), advance, setAdvance, 1, 365, 1],
            ["r-cutoff", t("shop.cancelCutoff"), cutoffH, setCutoffH, 0, 168, 0.5],
          ] as const
        ).map(([id, label, value, set, min, max, step]) => (
          <div key={id} className="grid gap-1.5">
            <Label htmlFor={id}>{label}</Label>
            <Input id={id} type="number" min={min} max={max} step={step} value={value} onChange={(e) => set(e.target.value)} required />
          </div>
        ))}
        <Button type="submit" size="sm" className="justify-self-start" disabled={save.isPending}>
          {save.isPending ? t("shop.saving") : t("shop.save")}
        </Button>
      </form>
    </Section>
  );
}

// ---------------------------------------------------------------- services

function ServiceRow({ s, onSave, busy }: { s?: ShopOverview["services"][number]; onSave: (v: Record<string, unknown>) => void; busy: boolean }) {
  const t = useT();
  const [name, setName] = useState(s?.name ?? "");
  const [duration, setDuration] = useState(String(s?.durationMin ?? 30));
  const [price, setPrice] = useState(s?.priceRupees == null ? "" : String(s.priceRupees));
  const [active, setActive] = useState(s?.active ?? true);
  const dirty = !s || name !== s.name || Number(duration) !== s.durationMin || (price === "" ? null : Number(price)) !== s.priceRupees || active !== s.active;
  return (
    <form
      className="grid grid-cols-[1fr_5rem_6rem_auto_auto] items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({
          ...(s ? { id: s.id } : {}),
          name: name.trim(),
          durationMin: Number(duration),
          priceRupees: price === "" ? null : Number(price),
          active,
        });
        if (!s) {
          setName("");
          setPrice("");
        }
      }}
    >
      <Input aria-label={t("shop.service")} value={name} onChange={(e) => setName(e.target.value)} placeholder={s ? undefined : t("shop.addService")} required maxLength={80} />
      <Input aria-label={t("shop.duration")} type="number" min={5} max={1440} step={5} value={duration} onChange={(e) => setDuration(e.target.value)} required />
      <Input aria-label={t("shop.price")} type="number" min={0} step={1} value={price} onChange={(e) => setPrice(e.target.value)} placeholder="₹" />
      <Switch aria-label={t("shop.active")} checked={active} onCheckedChange={setActive} />
      <Button type="submit" size="sm" variant={s ? "outline" : "default"} disabled={busy || !dirty || !name.trim()}>
        {s ? t("shop.save") : <IconPlus className="size-4" aria-label={t("shop.addService")} />}
      </Button>
    </form>
  );
}

function ServicesSection({ o }: { o: ShopOverview }) {
  const t = useT();
  const save = useSave("save-service");
  return (
    <Section title={t("shop.services")}>
      <div className="grid grid-cols-[1fr_5rem_6rem_auto_auto] gap-2 text-xs text-muted-foreground">
        <span>{t("shop.service")}</span>
        <span>{t("shop.duration")}</span>
        <span>{t("shop.price")}</span>
        <span>{t("shop.active")}</span>
        <span />
      </div>
      {o.services.map((s) => (
        <ServiceRow key={`${s.id}:${s.name}:${s.durationMin}:${s.priceRupees}:${s.active}`} s={s} busy={save.isPending} onSave={(v) => save.mutate(v)} />
      ))}
      <ServiceRow key={`new-${o.services.length}`} busy={save.isPending} onSave={(v) => save.mutate(v)} />
    </Section>
  );
}

// ---------------------------------------------------------------- team

function TeamSection({ o }: { o: ShopOverview }) {
  const t = useT();
  const save = useSave("save-staff-or-bay");
  const [newName, setNewName] = useState("");
  return (
    <Section id="team" title={t("shop.team")}>
      <ul className="flex flex-col gap-2">
        {o.resources.map((r) => (
          <li key={r.id} className="flex items-center gap-3">
            <span className="flex-1 text-sm">{r.name}</span>
            <Switch aria-label={`${r.name} ${t("shop.active")}`} checked={r.active} disabled={save.isPending} onCheckedChange={(active) => save.mutate({ id: r.id, active })} />
          </li>
        ))}
      </ul>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!newName.trim()) return;
          save.mutate({ name: newName.trim() }, { onSuccess: () => setNewName("") });
        }}
      >
        <Input aria-label={t("shop.memberName")} placeholder={t("shop.memberName")} value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={60} />
        <Button type="submit" size="sm" disabled={save.isPending || !newName.trim()}>
          <IconPlus className="size-4" />
          {t("shop.addMember")}
        </Button>
      </form>
    </Section>
  );
}

// ---------------------------------------------------------------- hours

type DayRow = { open: boolean; start: string; end: string };

function HoursSection({ o }: { o: ShopOverview }) {
  const t = useT();
  const save = useSave("set-hours");
  const shopHours = o.hours.filter((h) => h.resourceId === null);
  const initial = (): DayRow[] =>
    WEEKDAYS.map((_, d) => {
      const spans = shopHours.filter((h) => h.weekday === d);
      return spans.length
        ? { open: true, start: spans[0]!.startTime, end: spans[spans.length - 1]!.endTime }
        : { open: false, start: "10:00", end: "20:00" };
    });
  const [days, setDays] = useState<DayRow[]>(initial);
  const hasSplit = WEEKDAYS.some((_, d) => shopHours.filter((h) => h.weekday === d).length > 1);
  useEffect(() => setDays(initial()), [o.hours]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (d: number, patch: Partial<DayRow>) => setDays((prev) => prev.map((row, i) => (i === d ? { ...row, ...patch } : row)));

  return (
    <Section title={t("shop.hours")}>
      {hasSplit && <p className="text-xs text-muted-foreground">{t("shop.splitShiftNote")}</p>}
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({
            hours: days.flatMap((row, weekday) => (row.open ? [{ weekday, startTime: row.start, endTime: row.end }] : [])),
          });
        }}
      >
        {days.map((row, d) => (
          <div key={WEEKDAYS[d]} className="grid grid-cols-[6.5rem_auto_1fr_1fr] items-center gap-2">
            <span className="text-sm">{WEEKDAYS[d]}</span>
            <Switch aria-label={`${WEEKDAYS[d]} ${t("shop.open")}`} checked={row.open} onCheckedChange={(open) => set(d, { open })} />
            {row.open ? (
              <>
                <Input aria-label={`${WEEKDAYS[d]} ${t("shop.from")}`} type="time" value={row.start} onChange={(e) => set(d, { start: e.target.value })} required />
                <Input aria-label={`${WEEKDAYS[d]} ${t("shop.to")}`} type="time" value={row.end} onChange={(e) => set(d, { end: e.target.value })} required />
              </>
            ) : (
              <span className="col-span-2 text-sm text-muted-foreground">{t("shop.closed")}</span>
            )}
          </div>
        ))}
        <Button type="submit" size="sm" className="self-start" disabled={save.isPending}>
          {save.isPending ? t("shop.saving") : t("shop.save")}
        </Button>
      </form>
    </Section>
  );
}

// ---------------------------------------------------------------- closures

const WHOLE_SHOP = "shop";

function ClosuresSection({ o }: { o: ShopOverview }) {
  const t = useT();
  const tz = shopTimeZone(o);
  const block = useSave("block-time");
  const unblock = useSave("unblock-time");
  const [from, setFrom] = useState(todayIn(tz));
  const [to, setTo] = useState(todayIn(tz));
  const [who, setWho] = useState(WHOLE_SHOP);
  const [reason, setReason] = useState("");
  const names = new Map(o.resources.map((r) => [r.id, r.name]));
  return (
    <Section title={t("shop.closures")}>
      {o.closures.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("shop.noClosures")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {o.closures.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="tabular-nums">
                {formatDateTime(c.startsAt, tz)} → {formatDateTime(c.endsAt, tz)}
              </span>
              <span className="text-muted-foreground">
                {c.resourceId ? names.get(c.resourceId) : t("shop.wholeShop")}
                {c.reason ? ` · ${c.reason}` : ""}
              </span>
              <SafeDestructiveAction
                className="ml-auto"
                label={t("shop.remove")}
                confirmTitle={t("shop.removeTitle")}
                confirmDescription={t("shop.removeBody")}
                confirmLabel={t("shop.remove")}
                onConfirm={() => unblock.mutateAsync({ id: c.id }).then(() => undefined)}
              />
            </li>
          ))}
        </ul>
      )}
      <form
        className="grid gap-2 sm:grid-cols-[1fr_1fr_1fr_1.5fr_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          if (to < from) return;
          block.mutate(
            {
              startsAt: localToIso(from, "00:00", tz),
              endsAt: localToIso(addDays(to, 1), "00:00", tz),
              ...(who !== WHOLE_SHOP ? { resourceId: who } : {}),
              ...(reason.trim() ? { reason: reason.trim() } : {}),
            },
            { onSuccess: () => setReason("") },
          );
        }}
      >
        <div className="grid gap-1.5">
          <Label htmlFor="c-from">{t("shop.from")}</Label>
          <Input id="c-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} required />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="c-to">{t("shop.to")}</Label>
          <Input id="c-to" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} required />
        </div>
        <div className="grid gap-1.5">
          <Label>{t("shop.staff")}</Label>
          <Select value={who} onValueChange={setWho}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={WHOLE_SHOP}>{t("shop.wholeShop")}</SelectItem>
              {o.resources.map((r) => (
                <SelectItem key={r.id} value={r.id}>
                  {r.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="c-reason">{t("shop.reason")}</Label>
          <Input id="c-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="Diwali" />
        </div>
        <Button type="submit" size="sm" disabled={block.isPending}>
          {t("shop.block")}
        </Button>
      </form>
    </Section>
  );
}

export default function ShopSetup() {
  const o = useOutletContext<ShopOverview>();
  const { hash } = useLocation();
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView({ block: "start" });
  }, [hash]);
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col">
      <ProfileSection o={o} />
      <ContactsSection o={o} />
      <RulesSection o={o} />
      <ServicesSection o={o} />
      <TeamSection o={o} />
      <HoursSection o={o} />
      <ClosuresSection o={o} />
    </div>
  );
}
