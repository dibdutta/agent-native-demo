/**
 * Public shop page: /b/<slug>. Open to signed-out visitors (see
 * app/lib/public-paths.ts and server/plugins/auth.ts). Reads only the
 * anonymous /api/public/shops/<slug>/* endpoints; no owner actions or settings.
 */
import { useT } from "@agent-native/core/client/i18n";
import { IconCalendarEvent, IconCar, IconLock, IconMessageCircle, IconScissors } from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useParams } from "react-router";

import { BookingForm } from "@/components/public/BookingForm";
import { ChatBooking } from "@/components/public/ChatBooking";
import { MyBookings } from "@/components/public/MyBookings";
import { ShopDetails } from "@/components/public/ShopDetails";
import { type PublicShop, PublicApiError, captureTokenFromUrl, publicApi } from "@/components/public/api";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export function meta() {
  return [{ title: "Book an appointment" }, { name: "robots", content: "noindex" }];
}

export default function PublicShopPage() {
  const t = useT();
  const { slug = "" } = useParams();
  const [tab, setTab] = useState("form");
  // Opening a private link (/b/<slug>#k=…) signs the customer in on this device.
  useEffect(() => {
    if (/(?:^#|&)k=/.test(window.location.hash)) {
      captureTokenFromUrl(slug);
      setTab("mine");
    }
  }, [slug]);
  const shop = useQuery({
    queryKey: ["public-shop", slug],
    queryFn: () => publicApi<PublicShop>(slug, ""),
    retry: (count, err) => !(err instanceof PublicApiError && err.status === 404) && count < 2,
    staleTime: 60_000,
  });

  useEffect(() => {
    if (shop.data) document.title = `${shop.data.name} · Book an appointment`;
  }, [shop.data]);

  if (shop.isPending) {
    return (
      <main className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-4 py-8" aria-busy="true">
        <span className="sr-only">{t("publicShop.loading")}</span>
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-4 w-96 max-w-full" />
        <div className="grid gap-6 md:grid-cols-[1fr_20rem]">
          <Skeleton className="h-96" />
          <Skeleton className="h-96" />
        </div>
      </main>
    );
  }

  if (shop.isError) {
    const notFound = shop.error instanceof PublicApiError && shop.error.status === 404;
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-2 px-4 text-center">
        <h1 className="text-lg font-semibold">{notFound ? t("publicShop.notFound") : shop.error.message}</h1>
        {notFound ? <p className="text-sm text-muted-foreground">{t("publicShop.notFoundBody")}</p> : null}
      </main>
    );
  }

  const s = shop.data;
  const VerticalIcon = s.vertical === "garage" ? IconCar : IconScissors;
  return (
    <div className="min-h-dvh bg-background">
      <header className="border-b bg-muted/30">
        <div className="mx-auto flex max-w-5xl flex-col gap-2 px-4 py-6 sm:py-8">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{s.name}</h1>
            <Badge variant="secondary" className="gap-1">
              <VerticalIcon className="size-3.5" aria-hidden />
              {s.vertical === "garage" ? t("publicShop.garage") : t("publicShop.salon")}
            </Badge>
          </div>
          {s.city ? <p className="text-sm text-muted-foreground">{s.city}</p> : null}
          {s.description ? <p className="max-w-2xl text-sm">{s.description}</p> : null}
        </div>
      </header>

      <main className="mx-auto grid max-w-5xl gap-8 px-4 py-6 md:grid-cols-[minmax(0,1fr)_20rem] md:py-8">
        <section aria-label={t("publicShop.bookTab")} className="min-w-0">
          <Tabs value={tab} onValueChange={setTab}>
            <TabsList className="mb-4">
              <TabsTrigger value="form" className="gap-1.5">
                <IconCalendarEvent className="size-4" aria-hidden /> {t("publicShop.bookTab")}
              </TabsTrigger>
              <TabsTrigger value="chat" className="gap-1.5">
                <IconMessageCircle className="size-4" aria-hidden /> {t("publicShop.chatTab")}
              </TabsTrigger>
              <TabsTrigger value="mine" className="gap-1.5">
                <IconLock className="size-4" aria-hidden /> {t("publicShop.myTab")}
              </TabsTrigger>
            </TabsList>
            <TabsContent value="form">
              <BookingForm shop={s} onShowMine={() => setTab("mine")} />
            </TabsContent>
            <TabsContent value="chat">
              <ChatBooking shop={s} onShowMine={() => setTab("mine")} />
            </TabsContent>
            <TabsContent value="mine">
              <MyBookings shop={s} />
            </TabsContent>
          </Tabs>
        </section>
        <aside aria-label={t("publicShop.details")} className="md:border-l md:pl-8">
          <ShopDetails shop={s} />
        </aside>
      </main>
    </div>
  );
}
