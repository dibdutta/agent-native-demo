import { useActionMutation, useActionQuery } from "@agent-native/core/client/hooks";
import { useT } from "@agent-native/core/client/i18n";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { shopErrorMessage } from "@/lib/shop-errors";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { formatTime } from "@/lib/shop-time";
import { cn } from "@/lib/utils";

import { type ShopOverview, shopTimeZone } from "./types";

const ANY = "any";

export function NewBookingDialog({
  open,
  onOpenChange,
  overview,
  date: initialDate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  overview: ShopOverview;
  date: string;
}) {
  const t = useT();
  const tz = shopTimeZone(overview);
  const isGarage = overview.shop.vertical === "garage";
  const services = overview.services.filter((s) => s.active);
  const [serviceId, setServiceId] = useState(services[0]?.id ?? "");
  const [resourceId, setResourceId] = useState(ANY);
  const [date, setDate] = useState(initialDate);
  const [startsAt, setStartsAt] = useState<string | null>(null);
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [reg, setReg] = useState("");
  const [model, setModel] = useState("");
  const [notes, setNotes] = useState("");

  useEffect(() => {
    if (open) setDate(initialDate);
  }, [open, initialDate]);
  useEffect(() => setStartsAt(null), [serviceId, resourceId, date]);

  const staff = useMemo(
    () => overview.resources.filter((r) => r.active && r.serviceIds.includes(serviceId)),
    [overview.resources, serviceId],
  );
  const slotsQuery = useActionQuery(
    "find-slots",
    { serviceId, date, days: 1, ...(resourceId !== ANY ? { resourceId } : {}) },
    { enabled: open && Boolean(serviceId) },
  );
  const slots = slotsQuery.data?.locations[0]?.slots ?? [];

  const book = useActionMutation("book-appointment", {
    onSuccess: () => {
      toast.success(t("shop.booked"));
      setPhone("");
      setName("");
      setReg("");
      setModel("");
      setNotes("");
      onOpenChange(false);
    },
    onError: (error) => toast.error(shopErrorMessage(error, t("shop.bookFailed"))),
  });

  const canSubmit = Boolean(serviceId && startsAt && phone.replace(/\D/g, "").length >= 10 && (!isGarage || reg.trim()));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("shop.newBooking")}</DialogTitle>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!canSubmit || !startsAt) return;
            const [make, ...rest] = model.trim().split(/\s+/);
            book.mutate({
              serviceId,
              startsAt,
              customerPhone: phone,
              ...(name.trim() ? { customerName: name.trim() } : {}),
              ...(resourceId !== ANY ? { resourceId } : {}),
              ...(notes.trim() ? { notes: notes.trim() } : {}),
              ...(isGarage
                ? {
                    vehicle: {
                      regNumber: reg,
                      ...(make ? { make } : {}),
                      ...(rest.length ? { model: rest.join(" ") } : {}),
                    },
                  }
                : {}),
            });
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label>{t("shop.service")}</Label>
              <Select value={serviceId} onValueChange={setServiceId}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {services.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name} · {s.durationMin}m
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label>{t("shop.staff")}</Label>
              <Select value={resourceId} onValueChange={setResourceId}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ANY}>{t("shop.staffAny")}</SelectItem>
                  {staff.map((r) => (
                    <SelectItem key={r.id} value={r.id}>
                      {r.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="nb-date">{t("shop.date")}</Label>
            <Input id="nb-date" type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
          </div>

          <fieldset className="grid gap-1.5">
            <legend className="mb-1.5 text-sm font-medium">{t("shop.pickSlot")}</legend>
            {slotsQuery.isPending ? (
              <div className="flex flex-wrap gap-2">
                {Array.from({ length: 8 }, (_, i) => (
                  <Skeleton key={i} className="h-8 w-20" />
                ))}
              </div>
            ) : slots.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("shop.noSlots")}</p>
            ) : (
              <div className="flex max-h-36 flex-wrap gap-2 overflow-auto">
                {slots.map((s) => (
                  <button
                    key={s.startsAt}
                    type="button"
                    aria-pressed={startsAt === s.startsAt}
                    onClick={() => setStartsAt(s.startsAt)}
                    className={cn(
                      "h-8 rounded-md border px-3 text-sm tabular-nums transition-colors",
                      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      startsAt === s.startsAt ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted",
                    )}
                  >
                    {formatTime(s.startsAt, tz)}
                  </button>
                ))}
              </div>
            )}
          </fieldset>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="nb-phone">{t("shop.phone")}</Label>
              <Input id="nb-phone" type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="98765 43210" required />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="nb-name">{t("shop.customerName")}</Label>
              <Input id="nb-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
            </div>
          </div>

          {isGarage && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="nb-reg">{t("shop.vehicleReg")}</Label>
                <Input id="nb-reg" value={reg} onChange={(e) => setReg(e.target.value.toUpperCase())} placeholder="MH12AB1234" required />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="nb-model">{t("shop.vehicleModel")}</Label>
                <Input id="nb-model" value={model} onChange={(e) => setModel(e.target.value)} placeholder="Maruti Swift" />
              </div>
            </div>
          )}

          <div className="grid gap-1.5">
            <Label htmlFor="nb-notes">{t("shop.notes")}</Label>
            <Input id="nb-notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} />
          </div>

          <DialogFooter>
            <Button type="submit" disabled={!canSubmit || book.isPending}>
              {book.isPending ? t("shop.booking") : t("shop.book")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
