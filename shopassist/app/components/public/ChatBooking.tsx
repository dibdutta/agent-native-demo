import { useT } from "@agent-native/core/client/i18n";
import { IconRefresh, IconSend } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { type BookingSummary, type PublicShop, PublicApiError, publicApi, setAccessToken } from "./api";
import { BookingConfirmation } from "./BookingForm";
import { useAccessToken } from "./MyBookings";

type Bubble =
  | { kind: "user" | "assistant" | "error"; text: string }
  | { kind: "booking"; booking: BookingSummary };

interface ChatState {
  customer: { name: string; phone: string } | null;
  bubbles: Bubble[];
  /** Model messages as returned by the server; sent back each turn. */
  history: unknown[];
}

const EMPTY: ChatState = { customer: null, bubbles: [], history: [] };
const storageKey = (slug: string) => `shopassist-chat:${slug}`;

function loadState(slug: string): ChatState {
  try {
    const raw = sessionStorage.getItem(storageKey(slug));
    return raw ? { ...EMPTY, ...(JSON.parse(raw) as ChatState) } : EMPTY;
  } catch {
    return EMPTY;
  }
}

export function ChatBooking({ shop, onShowMine }: { shop: PublicShop; onShowMine?: (() => void) | undefined }) {
  const t = useT();
  const token = useAccessToken(shop.slug);
  const [state, setState] = useState<ChatState>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [startError, setStartError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Keep the conversation across reloads in this tab only.
  useEffect(() => {
    setState(loadState(shop.slug));
    setLoaded(true);
  }, [shop.slug]);
  useEffect(() => {
    if (loaded) sessionStorage.setItem(storageKey(shop.slug), JSON.stringify(state));
  }, [state, loaded, shop.slug]);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [state.bubbles.length, sending]);

  const send = async (text: string) => {
    const message = text.trim();
    if (!message || (!state.customer && !token) || sending) return;
    setDraft("");
    setSending(true);
    setState((s) => ({
      ...s,
      bubbles: [
        ...(s.bubbles.length === 0 && token ? [{ kind: "assistant" as const, text: t("publicShop.chatGreetingKnown") }] : s.bubbles),
        { kind: "user", text: message },
      ],
    }));
    try {
      const res = await publicApi<{
        reply: string;
        booking: BookingSummary | null;
        history: unknown[];
        accessToken: string | null;
      }>(shop.slug, "/chat", {
        method: "POST",
        body: { ...(state.customer ? { customer: state.customer } : {}), message, history: state.history },
        token,
      });
      if (res.accessToken) setAccessToken(shop.slug, res.accessToken);
      setState((s) => ({
        ...s,
        history: res.history,
        bubbles: [
          ...s.bubbles,
          { kind: "assistant", text: res.reply },
          ...(res.booking ? [{ kind: "booking" as const, booking: res.booking }] : []),
        ],
      }));
    } catch (err) {
      const text = err instanceof PublicApiError ? err.message : t("publicShop.notFoundBody");
      setState((s) => ({ ...s, bubbles: [...s.bubbles, { kind: "error", text }] }));
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  };

  if (!loaded) return null;

  // Returning customer with a private link: no need to type name/number.
  const bubbles: Bubble[] =
    state.bubbles.length === 0 && token ? [{ kind: "assistant", text: t("publicShop.chatGreetingKnown") }] : state.bubbles;

  if (!state.customer && !token) {
    return (
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          const digits = phone.replace(/\D/g, "");
          if (digits.length < 10) {
            setStartError(t("publicShop.mobileInvalid"));
            return;
          }
          const customer = { name: name.trim(), phone: phone.trim() };
          setState({
            customer,
            history: [],
            bubbles: [{ kind: "assistant", text: t("publicShop.chatGreeting", { name: customer.name.split(" ")[0] }) }],
          });
        }}
      >
        <div>
          <h3 className="font-semibold">{t("publicShop.chatIntroTitle", { shop: shop.name })}</h3>
          <p className="text-sm text-muted-foreground">{t("publicShop.chatIntroBody")}</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="pc-name">{t("publicShop.name")}</Label>
            <Input id="pc-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required minLength={2} maxLength={80} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="pc-phone">{t("publicShop.mobile")}</Label>
            <Input
              id="pc-phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="98765 43210"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              required
              maxLength={20}
              aria-invalid={startError ? true : undefined}
              aria-describedby={startError ? "pc-phone-error" : undefined}
            />
            {startError ? (
              <p id="pc-phone-error" className="text-xs text-destructive">
                {startError}
              </p>
            ) : null}
          </div>
        </div>
        <Button type="submit" className="self-stretch sm:self-start">
          {t("publicShop.startChat")}
        </Button>
        <p className="text-xs text-muted-foreground">{t("publicShop.privacy", { shop: shop.name })}</p>
      </form>
    );
  }

  const suggestions = shop.booking.needsVehicle
    ? [t("publicShop.suggestGarage1"), t("publicShop.suggestGarage2"), t("publicShop.suggestGarage3")]
    : [t("publicShop.suggestSalon1"), t("publicShop.suggestSalon2"), t("publicShop.suggestSalon3")];
  const showSuggestions = state.bubbles.filter((b) => b.kind === "user").length === 0;

  return (
    <div className="flex flex-col gap-3">
      <div
        className="flex max-h-[28rem] min-h-64 flex-col gap-2 overflow-y-auto rounded-lg border bg-muted/30 p-3"
        role="log"
        aria-live="polite"
        aria-label={t("publicShop.chatTab")}
      >
        {bubbles.map((b, i) =>
          b.kind === "booking" ? (
            <BookingConfirmation key={i} shop={shop} booking={b.booking} onShowMine={onShowMine} />
          ) : (
            <div
              key={i}
              className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm ${
                b.kind === "user"
                  ? "self-end bg-primary text-primary-foreground"
                  : b.kind === "error"
                    ? "self-start border border-destructive/40 text-destructive"
                    : "self-start border bg-background"
              }`}
            >
              {b.text}
            </div>
          ),
        )}
        {sending ? (
          <div className="self-start rounded-2xl border bg-background px-3 py-2 text-sm text-muted-foreground">
            {t("publicShop.thinking")}
          </div>
        ) : null}
        <div ref={endRef} />
      </div>

      {showSuggestions ? (
        <div className="flex flex-wrap gap-2">
          {suggestions.map((s) => (
            <Button key={s} type="button" variant="outline" size="sm" className="rounded-full" onClick={() => void send(s)} disabled={sending}>
              {s}
            </Button>
          ))}
        </div>
      ) : null}

      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void send(draft);
        }}
      >
        <Input
          ref={inputRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={t("publicShop.chatPlaceholder")}
          aria-label={t("publicShop.chatPlaceholder")}
          maxLength={1000}
          autoComplete="off"
        />
        <Button type="submit" disabled={sending || !draft.trim()} aria-label={t("publicShop.send")}>
          <IconSend className="size-4" aria-hidden />
        </Button>
      </form>
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">{t("publicShop.aiNote")}</p>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            sessionStorage.removeItem(storageKey(shop.slug));
            setState(EMPTY);
          }}
        >
          <IconRefresh className="size-4" aria-hidden /> {t("publicShop.restart")}
        </Button>
      </div>
    </div>
  );
}
