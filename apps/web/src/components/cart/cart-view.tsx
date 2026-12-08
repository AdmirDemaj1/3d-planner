"use client";

import { Alert, Button, Card, CardContent, Spinner } from "@homecraft/ui";
import { formatLength } from "@homecraft/geometry";
import { Box, Minus, Plus, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { Link } from "@/i18n/navigation";
import { API_URL, type ApiFailure } from "@/lib/api";
import { useErrorMessage } from "@/lib/auth/use-error-message";
import {
  type Cart,
  type CartLine,
  availableFrom,
  removeFromCart,
  setCartQuantity,
  useCart,
} from "@/lib/cart";
import { formatPrice } from "@/lib/format";

function Line({ line, onFailure }: { line: CartLine; onFailure: (f: ApiFailure | null) => void }) {
  const t = useTranslations("cart");
  const locale = useLocale();
  const [busy, setBusy] = useState(false);
  const title = locale === "ar" ? line.titleAr : line.titleEn;
  const variantName = locale === "ar" ? line.variantNameAr : line.variantNameEn;

  async function change(quantity: number) {
    setBusy(true);
    onFailure(
      quantity === 0
        ? await removeFromCart(line.variantId)
        : await setCartQuantity(line.variantId, quantity),
    );
    setBusy(false);
  }

  return (
    <li
      className="grid grid-cols-[5rem_1fr] gap-4 py-4 sm:grid-cols-[6rem_1fr_auto]"
      data-testid="cart-line"
      aria-busy={busy}
    >
      <Link
        href={`/p/${line.slug}`}
        className="block aspect-square overflow-hidden rounded-md bg-muted"
      >
        {line.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- API-hosted image
          <img src={`${API_URL}${line.imageUrl}`} alt="" className="size-full object-cover" />
        ) : (
          <Box aria-hidden className="m-auto mt-6 size-8 text-muted-foreground" />
        )}
      </Link>
      <div className="grid content-start gap-1">
        <Link href={`/p/${line.slug}`} className="font-medium hover:underline">
          {title}
        </Link>
        <span className="text-sm text-muted-foreground">
          {variantName ? `${variantName} · ` : ""}
          <span dir="ltr">
            {formatLength(line.widthMm, "cm")} × {formatLength(line.depthMm, "cm")} ×{" "}
            {formatLength(line.heightMm, "cm")}
          </span>
        </span>
        <span className="text-sm">{formatPrice(line.unitPriceMinor, line.currency, locale)}</span>
        {line.issue ? (
          <span className="text-sm text-red-700" data-testid="line-issue">
            {line.issue === "price_changed"
              ? t("issues.price_changed", {
                  old: formatPrice(line.unitPriceAtAddMinor, line.currency, locale),
                })
              : line.issue === "insufficient_stock"
                ? t("issues.insufficient_stock", { count: line.stock })
                : t(`issues.${line.issue}`)}
          </span>
        ) : null}
      </div>
      <div className="col-span-2 flex items-center justify-between gap-4 sm:col-span-1 sm:grid sm:content-start sm:justify-items-end">
        <div className="flex items-center rounded-md border border-border">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => change(line.quantity - 1)}
            disabled={busy}
            aria-label={t("decrease")}
          >
            <Minus aria-hidden className="size-4" />
          </Button>
          <span className="w-8 text-center text-sm" data-testid="line-quantity" aria-live="polite">
            {line.quantity}
          </span>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => change(line.quantity + 1)}
            disabled={busy || line.quantity >= Math.min(99, line.stock)}
            aria-label={t("increase")}
          >
            <Plus aria-hidden className="size-4" />
          </Button>
        </div>
        <span className="font-semibold" data-testid="line-total">
          {formatPrice(line.lineTotalMinor, line.currency, locale)}
        </span>
        <Button variant="ghost" size="sm" onClick={() => change(0)} disabled={busy}>
          <Trash2 aria-hidden className="size-4" /> {t("remove")}
        </Button>
      </div>
    </li>
  );
}

export function Summary({ cart }: { cart: Cart }) {
  const t = useTranslations("cart");
  const locale = useLocale();
  const remaining = cart.freeDeliveryThresholdMinor - cart.subtotalMinor;
  return (
    <dl className="grid gap-2 text-sm" data-testid="cart-summary">
      <div className="flex justify-between">
        <dt>{t("subtotal")}</dt>
        <dd data-testid="subtotal">{formatPrice(cart.subtotalMinor, cart.currency, locale)}</dd>
      </div>
      <div className="flex justify-between">
        <dt>{t("delivery")}</dt>
        <dd data-testid="delivery-fee">
          {cart.deliveryFeeMinor === 0
            ? t("free")
            : formatPrice(cart.deliveryFeeMinor, cart.currency, locale)}
        </dd>
      </div>
      {cart.deliveryFeeMinor > 0 && remaining > 0 ? (
        <p className="text-xs text-muted-foreground">
          {t("freeDeliveryHint", { amount: formatPrice(remaining, cart.currency, locale) })}
        </p>
      ) : null}
      <div className="flex justify-between border-t border-border pt-2 text-base font-semibold">
        <dt>{t("total")}</dt>
        <dd data-testid="total">{formatPrice(cart.totalMinor, cart.currency, locale)}</dd>
      </div>
    </dl>
  );
}

export function CartView() {
  const t = useTranslations("cart");
  const errorMessage = useErrorMessage();
  const { cart, loading } = useCart();
  const [failure, setFailure] = useState<ApiFailure | null>(null);

  if (!cart) return <Spinner label={t("loading")} className="m-6" />;
  const available = availableFrom(failure);

  return (
    <section className="mx-auto grid max-w-6xl gap-6 px-4 py-8">
      <h1 className="text-3xl font-semibold">{t("title")}</h1>
      {cart.items.length === 0 ? (
        <div className="grid justify-items-start gap-4" data-testid="cart-empty">
          <p className="text-muted-foreground">{t("empty")}</p>
          <Button asChild>
            <Link href="/search">{t("continueShopping")}</Link>
          </Button>
        </div>
      ) : (
        <div className="grid gap-8 lg:grid-cols-[1fr_22rem]">
          <div>
            {failure ? (
              <Alert variant="error" className="mb-2">
                {available !== null
                  ? t("onlyAvailable", { count: available })
                  : errorMessage(failure)}
              </Alert>
            ) : null}
            <ul className="divide-y divide-border" aria-busy={loading}>
              {cart.items.map((line) => (
                <Line key={line.variantId} line={line} onFailure={setFailure} />
              ))}
            </ul>
          </div>
          <Card className="h-fit">
            <CardContent className="grid gap-4 pt-6">
              <Summary cart={cart} />
              {!cart.canCheckout ? <Alert variant="warning">{t("fixIssues")}</Alert> : null}
              <Button
                asChild={cart.canCheckout}
                size="lg"
                disabled={!cart.canCheckout}
                data-testid="go-to-checkout"
              >
                {cart.canCheckout ? (
                  <Link href="/checkout">{t("checkout")}</Link>
                ) : (
                  <span>{t("checkout")}</span>
                )}
              </Button>
            </CardContent>
          </Card>
        </div>
      )}
    </section>
  );
}
