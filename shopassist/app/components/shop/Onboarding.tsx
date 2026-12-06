import { useActionMutation } from "@agent-native/core/client/hooks";
import { useT } from "@agent-native/core/client/i18n";
import { IconBuildingStore, IconCar, IconScissors } from "@tabler/icons-react";
import { useState } from "react";
import { toast } from "sonner";

import { shopErrorMessage } from "@/lib/shop-errors";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

type Vertical = "salon" | "garage";

export function Onboarding() {
  const t = useT();
  const [vertical, setVertical] = useState<Vertical>("salon");
  const [name, setName] = useState("");
  const [city, setCity] = useState("");
  const setup = useActionMutation("setup-shop", {
    onSuccess: () => toast.success(t("shop.created")),
    onError: (error) => toast.error(shopErrorMessage(error, t("shop.saveFailed"))),
  });

  const options: Array<{ value: Vertical; label: string; hint: string; icon: typeof IconScissors }> = [
    { value: "salon", label: t("shop.salon"), hint: t("shop.salonHint"), icon: IconScissors },
    { value: "garage", label: t("shop.garage"), hint: t("shop.garageHint"), icon: IconCar },
  ];

  return (
    <form
      className="mx-auto flex w-full max-w-xl flex-col gap-6 p-6"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim().length < 2) return;
        setup.mutate({ vertical, name: name.trim(), ...(city.trim() ? { city: city.trim() } : {}) });
      }}
    >
      <div className="flex items-center gap-3">
        <IconBuildingStore className="size-6 text-muted-foreground" strokeWidth={1.8} />
        <div>
          <h1 className="text-lg font-semibold">{t("shop.onboardingTitle")}</h1>
          <p className="text-sm text-muted-foreground">{t("shop.onboardingBody")}</p>
        </div>
      </div>

      <div role="radiogroup" className="grid gap-3 sm:grid-cols-2">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={vertical === o.value}
            onClick={() => setVertical(o.value)}
            className={cn(
              "flex flex-col items-start gap-1 rounded-lg border p-4 text-left transition-colors",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              vertical === o.value ? "border-primary bg-primary/5" : "hover:bg-muted",
            )}
          >
            <o.icon className="size-5" strokeWidth={1.8} />
            <span className="font-medium">{o.label}</span>
            <span className="text-xs text-muted-foreground">{o.hint}</span>
          </button>
        ))}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor="shop-name">{t("shop.shopName")}</Label>
          <Input id="shop-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required autoFocus />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="shop-city">{t("shop.city")}</Label>
          <Input id="shop-city" value={city} onChange={(e) => setCity(e.target.value)} maxLength={60} />
        </div>
      </div>

      <Button type="submit" disabled={setup.isPending || name.trim().length < 2} className="self-start">
        {setup.isPending ? t("shop.creating") : t("shop.create")}
      </Button>
    </form>
  );
}
