"use client";

import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Field,
  Input,
  Select,
  Spinner,
  Textarea,
} from "@homecraft/ui";
import { useLocale, useTranslations } from "next-intl";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { RequireAuth } from "@/components/auth/require-auth";
import { Link, useRouter } from "@/i18n/navigation";
import {
  type ApiFailure,
  type Me,
  type Schemas,
  hasFieldError,
  publicApi,
  toFailure,
} from "@/lib/api";
import { api } from "@/lib/auth/session";
import { useErrorMessage } from "@/lib/auth/use-error-message";
import { loadCart, useCart } from "@/lib/cart";
import { formatPrice } from "@/lib/format";
import { Summary } from "./cart-view";

type Options = Schemas["CheckoutOptionsDto"];

function Checkout({ user }: { user: Me }) {
  const t = useTranslations("checkout");
  const locale = useLocale() as "en" | "ar";
  const router = useRouter();
  const errorMessage = useErrorMessage();
  const cart = useCart((s) => s.cart);
  const [options, setOptions] = useState<Options | null>(null);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [pending, setPending] = useState(false);
  // One key per checkout attempt on this page: a double click or network retry cannot create two orders.
  const idempotencyKey = useRef(crypto.randomUUID());

  useEffect(() => {
    void loadCart();
    publicApi
      .GET("/v1/checkout/options")
      .then(({ data }) => setOptions(data ?? null))
      .catch(() => setOptions(null));
  }, []);

  if (!cart || !options) return <Spinner label={t("loading")} className="m-6" />;
  if (cart.items.length === 0) {
    return (
      <div className="grid justify-items-start gap-4">
        <p>{t("emptyCart")}</p>
        <Button asChild>
          <Link href="/search">{t("continueShopping")}</Link>
        </Button>
      </div>
    );
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!cart) return;
    const f = new FormData(e.currentTarget);
    const str = (k: string) => String(f.get(k) ?? "").trim();
    setPending(true);
    setFailure(null);
    try {
      const { data, error, response } = await api.POST("/v1/checkout", {
        params: { header: { "Idempotency-Key": idempotencyKey.current } },
        body: {
          shippingAddress: {
            fullName: str("fullName"),
            phone: str("phone"),
            emirate: str("emirate") as Options["emirates"][number],
            area: str("area"),
            street: str("street"),
            building: str("building"),
            ...(str("apartment") ? { apartment: str("apartment") } : {}),
            ...(str("notes") ? { notes: str("notes") } : {}),
          },
          paymentMethod: str("paymentMethod"),
          expectedTotalMinor: cart.totalMinor,
          locale,
        },
      });
      if (data) {
        await loadCart();
        router.replace(`/orders/${data.number}?placed=1`);
        return;
      }
      const f2 = toFailure(error, response);
      setFailure(f2);
      if (f2.code === "PRICE_CHANGED" || f2.code === "OUT_OF_STOCK") {
        // Show the shopper the new reality; a fresh attempt gets a fresh key.
        await loadCart();
        idempotencyKey.current = crypto.randomUUID();
      }
    } catch {
      setFailure(toFailure(null));
    } finally {
      setPending(false);
    }
  }

  const err = (field: string) =>
    hasFieldError(failure, `shippingAddress.${field}`) ? t("invalidField") : undefined;
  const message =
    failure?.code === "PRICE_CHANGED"
      ? t("priceChanged", { total: formatPrice(cart.totalMinor, cart.currency, locale) })
      : failure?.code === "OUT_OF_STOCK"
        ? t("outOfStock")
        : failure && failure.code !== "VALIDATION_FAILED"
          ? errorMessage(failure)
          : failure
            ? t("fixFields")
            : null;

  return (
    <form
      onSubmit={submit}
      className="grid gap-8 lg:grid-cols-[1fr_22rem]"
      data-testid="checkout-form"
    >
      <div className="grid content-start gap-6">
        <Card>
          <CardHeader>
            <CardTitle>{t("deliveryAddress")}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <Field id="fullName" label={t("fullName")} error={err("fullName")}>
              <Input
                id="fullName"
                name="fullName"
                autoComplete="name"
                required
                defaultValue={user.name ?? ""}
              />
            </Field>
            <Field id="phone" label={t("phone")} hint={t("phoneHint")} error={err("phone")}>
              <Input
                id="phone"
                name="phone"
                type="tel"
                dir="ltr"
                autoComplete="tel"
                required
                placeholder="+971 50 123 4567"
              />
            </Field>
            <Field id="emirate" label={t("emirate")} error={err("emirate")}>
              <Select id="emirate" name="emirate" required defaultValue="dubai">
                {options.emirates.map((e) => (
                  <option key={e} value={e}>
                    {t(`emirates.${e}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="area" label={t("area")} error={err("area")}>
              <Input id="area" name="area" required minLength={2} />
            </Field>
            <Field id="street" label={t("street")} error={err("street")}>
              <Input
                id="street"
                name="street"
                autoComplete="address-line1"
                required
                minLength={2}
              />
            </Field>
            <Field id="building" label={t("building")} error={err("building")}>
              <Input id="building" name="building" required />
            </Field>
            <Field id="apartment" label={t("apartment")} hint={t("optional")}>
              <Input id="apartment" name="apartment" autoComplete="address-line2" />
            </Field>
            <div className="sm:col-span-2">
              <Field id="notes" label={t("notes")} hint={t("optional")}>
                <Textarea id="notes" name="notes" maxLength={500} />
              </Field>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>{t("payment")}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-2">
            {options.paymentMethods.map((m, i) => (
              <label key={m.id} className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="paymentMethod"
                  value={m.id}
                  defaultChecked={i === 0}
                  required
                />
                {t(`methods.${m.id}`)}
              </label>
            ))}
            <p className="text-xs text-muted-foreground">{t("onlineComingSoon")}</p>
          </CardContent>
        </Card>
      </div>
      <Card className="h-fit">
        <CardHeader>
          <CardTitle>{t("summary")}</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4">
          <ul className="grid gap-1 text-sm">
            {cart.items.map((l) => (
              <li key={l.variantId} className="flex justify-between gap-2">
                <span>
                  {l.quantity} × {locale === "ar" ? l.titleAr : l.titleEn}
                </span>
                <span>{formatPrice(l.lineTotalMinor, l.currency, locale)}</span>
              </li>
            ))}
          </ul>
          <Summary cart={cart} />
          {message ? <Alert variant="error">{message}</Alert> : null}
          <Button
            type="submit"
            size="lg"
            disabled={pending || !cart.canCheckout}
            data-testid="place-order"
          >
            {pending ? t("placing") : t("placeOrder")}
          </Button>
          <Link href="/cart" className="text-sm text-primary hover:underline">
            {t("backToCart")}
          </Link>
        </CardContent>
      </Card>
    </form>
  );
}

export function CheckoutView() {
  const t = useTranslations("checkout");
  return (
    <section className="mx-auto grid max-w-6xl gap-6 px-4 py-8">
      <h1 className="text-3xl font-semibold">{t("title")}</h1>
      <RequireAuth>{(user) => <Checkout user={user} />}</RequireAuth>
    </section>
  );
}
