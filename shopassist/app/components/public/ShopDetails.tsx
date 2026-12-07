import { useT } from "@agent-native/core/client/i18n";
import {
  IconBrandInstagram,
  IconBrandWhatsapp,
  IconClock,
  IconExternalLink,
  IconMail,
  IconMapPin,
  IconPhone,
  IconWorld,
} from "@tabler/icons-react";
import type { ComponentType } from "react";

import { WEEKDAYS } from "@/lib/shop-time";

import { type PublicShop, contactHref } from "./api";

const CONTACT_ICON: Record<string, ComponentType<{ className?: string }>> = {
  phone: IconPhone,
  whatsapp: IconBrandWhatsapp,
  email: IconMail,
  website: IconWorld,
  instagram: IconBrandInstagram,
};

function fmt(hhmm: string) {
  const [h = 0, m = 0] = hhmm.split(":").map(Number);
  const suffix = h >= 12 ? "pm" : "am";
  const h12 = h % 12 || 12;
  return m ? `${h12}:${String(m).padStart(2, "0")} ${suffix}` : `${h12} ${suffix}`;
}

export function ShopDetails({ shop }: { shop: PublicShop }) {
  const t = useT();
  const address = [shop.address, shop.city, shop.pincode].filter(Boolean).join(", ");
  const mapsSearch = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    [shop.name, address].filter(Boolean).join(", "),
  )}`;
  const mapsLink = shop.mapUrl && /^https:\/\//.test(shop.mapUrl) ? shop.mapUrl : mapsSearch;
  const embed = address
    ? `https://maps.google.com/maps?q=${encodeURIComponent(`${shop.name}, ${address}`)}&z=15&output=embed`
    : null;
  const todayWeekday = new Date(`${shop.booking.today}T12:00:00Z`).getUTCDay();
  // Monday first, the way people read a week.
  const week = [1, 2, 3, 4, 5, 6, 0].map((d) => shop.hours.find((h) => h.weekday === d)!);

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="addr" className="flex flex-col gap-3">
        <h2 id="addr" className="flex items-center gap-2 text-sm font-semibold">
          <IconMapPin className="size-4 text-muted-foreground" aria-hidden /> {t("publicShop.address")}
        </h2>
        {address ? <p className="text-sm">{address}</p> : null}
        {embed ? (
          <iframe
            title={t("publicShop.mapTitle", { name: shop.name })}
            src={embed}
            className="aspect-[4/3] w-full rounded-lg border bg-muted sm:aspect-video"
            loading="lazy"
            referrerPolicy="no-referrer-when-downgrade"
          />
        ) : null}
        <a
          href={mapsLink}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 self-start text-sm font-medium underline-offset-4 hover:underline"
        >
          {t("publicShop.openInMaps")} <IconExternalLink className="size-3.5" aria-hidden />
        </a>
      </section>

      <section aria-labelledby="hours" className="flex flex-col gap-2">
        <h2 id="hours" className="flex items-center gap-2 text-sm font-semibold">
          <IconClock className="size-4 text-muted-foreground" aria-hidden /> {t("publicShop.hours")}
        </h2>
        <dl className="grid grid-cols-[6rem_1fr] gap-y-1 text-sm">
          {week.map((h) => {
            const isToday = h.weekday === todayWeekday;
            return (
              <div key={h.weekday} className={`contents ${isToday ? "font-semibold" : ""}`}>
                <dt className={isToday ? "" : "text-muted-foreground"}>
                  {WEEKDAYS[h.weekday]}
                  {isToday ? <span className="sr-only"> ({t("publicShop.today")})</span> : null}
                </dt>
                <dd>
                  {h.spans.length
                    ? h.spans.map((s) => `${fmt(s.start)} – ${fmt(s.end)}`).join(", ")
                    : t("publicShop.closed")}
                </dd>
              </div>
            );
          })}
        </dl>
      </section>

      {shop.contacts.length ? (
        <section aria-labelledby="contact" className="flex flex-col gap-2">
          <h2 id="contact" className="text-sm font-semibold">
            {t("publicShop.contact")}
          </h2>
          <ul className="flex flex-col gap-1.5">
            {shop.contacts.map((c) => {
              const Icon = CONTACT_ICON[c.kind] ?? IconPhone;
              const href = contactHref(c.kind, c.value);
              const external = c.kind === "website" || c.kind === "instagram" || c.kind === "whatsapp";
              const body = (
                <>
                  <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="text-muted-foreground">{t(`publicShop.contactKind.${c.kind}`)}</span>
                  <span className="truncate">{c.value}</span>
                  {c.label ? <span className="truncate text-xs text-muted-foreground">· {c.label}</span> : null}
                </>
              );
              return (
                <li key={`${c.kind}:${c.value}`}>
                  {href ? (
                    <a
                      href={href}
                      {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
                      className="flex min-h-9 items-center gap-2 rounded-md text-sm hover:underline"
                    >
                      {body}
                    </a>
                  ) : (
                    <span className="flex min-h-9 items-center gap-2 text-sm">{body}</span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
