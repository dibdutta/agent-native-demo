import type { getShopOverview } from "../../../server/domain/shop";

export type ShopOverview = NonNullable<Awaited<ReturnType<typeof getShopOverview>>>;

export function shopTimeZone(o: ShopOverview): string {
  return o.locations[0]?.timezone ?? "Asia/Kolkata";
}
