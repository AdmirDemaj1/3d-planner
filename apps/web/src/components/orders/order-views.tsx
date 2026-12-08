"use client";

import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Field,
  Input,
  Spinner,
  Textarea,
} from "@homecraft/ui";
import { formatLength } from "@homecraft/geometry";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from "react";
import { RequireAuth } from "@/components/auth/require-auth";
import { Link } from "@/i18n/navigation";
import { type ApiFailure, type Schemas, toFailure } from "@/lib/api";
import { api } from "@/lib/auth/session";
import { useErrorMessage } from "@/lib/auth/use-error-message";
import { formatPrice } from "@/lib/format";

type Order = Schemas["OrderDto"];
type Summary = Schemas["OrderSummaryDto"];
type Status = Order["status"];

export function OrderStatusBadge({ status }: { status: Status }) {
  const t = useTranslations("orders.status");
  const tone =
    status === "delivered"
      ? "success"
      : status === "cancelled"
        ? "danger"
        : status === "placed"
          ? "warning"
          : "neutral";
  return (
    <Badge tone={tone} data-testid="order-status">
      {t(status)}
    </Badge>
  );
}

function OrderDetail({ order, actions }: { order: Order; actions?: ReactNode }) {
  const t = useTranslations("orders");
  const tc = useTranslations("checkout");
  const locale = useLocale();
  const format = useFormatter();
  const a = order.shippingAddress;
  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold" dir="ltr">
          {order.number}
        </h1>
        <OrderStatusBadge status={order.status} />
        <Badge>{t(`payment.${order.paymentStatus}`)}</Badge>
      </div>
      <p className="text-sm text-muted-foreground">
        {t("placedOn", {
          date: format.dateTime(new Date(order.placedAt), {
            dateStyle: "medium",
            timeStyle: "short",
          }),
        })}
        {" · "}
        {tc(`methods.${order.paymentMethod}`)}
      </p>
      {actions}
      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <Card>
          <CardHeader>
            <CardTitle>{t("items")}</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-border">
              {order.items.map((i) => (
                <li key={i.sku} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
                  <span>
                    {i.quantity} ×{" "}
                    <Link href={`/p/${i.productSlug}`} className="font-medium hover:underline">
                      {locale === "ar" ? i.titleAr : i.titleEn}
                    </Link>{" "}
                    <span className="text-muted-foreground" dir="ltr">
                      ({formatLength(i.widthMm, "cm")} × {formatLength(i.depthMm, "cm")} ×{" "}
                      {formatLength(i.heightMm, "cm")})
                    </span>
                  </span>
                  <span>{formatPrice(i.lineTotalMinor, order.currency, locale)}</span>
                </li>
              ))}
            </ul>
            <dl className="mt-4 grid gap-1 border-t border-border pt-3 text-sm">
              <div className="flex justify-between">
                <dt>{t("subtotal")}</dt>
                <dd>{formatPrice(order.subtotalMinor, order.currency, locale)}</dd>
              </div>
              <div className="flex justify-between">
                <dt>{t("delivery")}</dt>
                <dd>
                  {order.deliveryFeeMinor === 0
                    ? t("free")
                    : formatPrice(order.deliveryFeeMinor, order.currency, locale)}
                </dd>
              </div>
              <div className="flex justify-between font-semibold">
                <dt>{t("total")}</dt>
                <dd data-testid="order-total">
                  {formatPrice(order.totalMinor, order.currency, locale)}
                </dd>
              </div>
            </dl>
          </CardContent>
        </Card>
        <div className="grid content-start gap-6">
          <Card>
            <CardHeader>
              <CardTitle>{t("deliverTo")}</CardTitle>
            </CardHeader>
            <CardContent className="text-sm">
              <p className="font-medium">{a.fullName}</p>
              <p dir="ltr" className="text-start">
                {a.phone}
              </p>
              <p>
                {a.building}
                {a.apartment ? `, ${a.apartment}` : ""}, {a.street}
              </p>
              <p>
                {a.area}, {tc(`emirates.${a.emirate}`)}
              </p>
              {a.notes ? <p className="mt-2 text-muted-foreground">{a.notes}</p> : null}
              {order.trackingNumber ? (
                <p className="mt-2">
                  {t("tracking")}: <span dir="ltr">{order.trackingNumber}</span>
                </p>
              ) : null}
              {order.customer ? (
                <p className="mt-2 text-muted-foreground" data-testid="order-customer">
                  {order.customer.email}
                </p>
              ) : null}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>{t("timeline")}</CardTitle>
            </CardHeader>
            <CardContent>
              <ol
                className="grid gap-2 border-s border-border ps-4 text-sm"
                data-testid="order-timeline"
              >
                {order.events.map((e, i) => (
                  <li key={i}>
                    <span className="font-medium">{t(`status.${e.status}`)}</span>{" "}
                    <span className="text-muted-foreground">
                      {format.dateTime(new Date(e.at), { dateStyle: "medium", timeStyle: "short" })}
                    </span>
                    {e.note ? <p className="text-muted-foreground">{e.note}</p> : null}
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

function OrderList({ admin }: { admin: boolean }) {
  const t = useTranslations("orders");
  const locale = useLocale();
  const format = useFormatter();
  const [status, setStatus] = useState<Status | "all">("all");
  const [items, setItems] = useState<Summary[] | null>(null);

  useEffect(() => {
    setItems(null);
    const query = { pageSize: 50, ...(status !== "all" ? { status } : {}) };
    const call = admin
      ? api.GET("/v1/admin/orders", { params: { query } })
      : api.GET("/v1/orders", { params: { query } });
    call.then(({ data }) => setItems(data?.items ?? [])).catch(() => setItems([]));
  }, [admin, status]);

  const href = (n: string) => (admin ? `/admin/orders/${n}` : `/orders/${n}`);
  return (
    <div className="grid gap-4">
      <h1 className="text-2xl font-semibold">{admin ? t("adminTitle") : t("title")}</h1>
      {admin ? (
        <div role="tablist" aria-label={t("filter")} className="flex flex-wrap gap-1">
          {(["all", "placed", "confirmed", "shipped", "delivered", "cancelled"] as const).map(
            (s) => (
              <button
                key={s}
                role="tab"
                aria-selected={s === status}
                onClick={() => setStatus(s)}
                className={`rounded-full px-3 py-1 text-sm ${s === status ? "bg-primary text-primary-foreground" : "bg-muted hover:bg-secondary"}`}
              >
                {s === "all" ? t("all") : t(`status.${s}`)}
              </button>
            ),
          )}
        </div>
      ) : null}
      {!items ? (
        <Spinner label={t("loading")} />
      ) : items.length === 0 ? (
        <p className="text-muted-foreground" data-testid="orders-empty">
          {t("empty")}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" data-testid="orders-table">
            <caption className="sr-only">{admin ? t("adminTitle") : t("title")}</caption>
            <thead className="text-muted-foreground">
              <tr>
                <th className="py-2 text-start font-medium">{t("number")}</th>
                <th className="py-2 text-start font-medium">{t("date")}</th>
                {admin ? <th className="py-2 text-start font-medium">{t("customer")}</th> : null}
                <th className="py-2 text-start font-medium">{t("statusLabel")}</th>
                <th className="py-2 text-end font-medium">{t("total")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {items.map((o) => (
                <tr key={o.number}>
                  <td className="py-2">
                    <Link
                      href={href(o.number)}
                      className="font-medium text-primary hover:underline"
                      dir="ltr"
                    >
                      {o.number}
                    </Link>
                  </td>
                  <td className="py-2">
                    {format.dateTime(new Date(o.placedAt), { dateStyle: "medium" })}
                  </td>
                  {admin ? <td className="py-2">{o.customerEmail}</td> : null}
                  <td className="py-2">
                    <OrderStatusBadge status={o.status} />
                  </td>
                  <td className="py-2 text-end">{formatPrice(o.totalMinor, o.currency, locale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function MyOrder({ number }: { number: string }) {
  const t = useTranslations("orders");
  const errorMessage = useErrorMessage();
  const placed = useSearchParams().get("placed") === "1";
  const [order, setOrder] = useState<Order | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [failure, setFailure] = useState<ApiFailure | null>(null);

  useEffect(() => {
    api
      .GET("/v1/orders/{number}", { params: { path: { number } } })
      .then(({ data }) => (data ? setOrder(data) : setNotFound(true)))
      .catch(() => setNotFound(true));
  }, [number]);

  async function cancel() {
    if (!window.confirm(t("confirmCancel"))) return;
    const { data, error, response } = await api.POST("/v1/orders/{number}/cancel", {
      params: { path: { number } },
      body: {},
    });
    if (data) setOrder(data);
    else setFailure(toFailure(error, response));
  }

  if (notFound) return <Alert variant="error">{t("notFound")}</Alert>;
  if (!order) return <Spinner label={t("loading")} />;
  return (
    <div className="grid gap-4">
      {placed ? (
        <Alert variant="success" data-testid="order-placed">
          {t("thankYou")}
        </Alert>
      ) : null}
      <OrderDetail
        order={order}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" size="sm">
              <Link href="/orders">{t("allOrders")}</Link>
            </Button>
            {order.cancellable ? (
              <Button variant="ghost" size="sm" onClick={cancel}>
                {t("cancelOrder")}
              </Button>
            ) : null}
            {failure ? <Alert variant="error">{errorMessage(failure)}</Alert> : null}
          </div>
        }
      />
    </div>
  );
}

const NEXT: Record<Status, ("confirmed" | "shipped" | "delivered" | "cancelled")[]> = {
  placed: ["confirmed", "cancelled"],
  confirmed: ["shipped", "cancelled"],
  shipped: ["delivered"],
  delivered: [],
  cancelled: [],
};

function AdminOrder({ number }: { number: string }) {
  const t = useTranslations("orders");
  const errorMessage = useErrorMessage();
  const [order, setOrder] = useState<Order | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [action, setAction] = useState<"shipped" | "cancelled" | "refund" | null>(null);

  const load = useCallback(async () => {
    const { data } = await api.GET("/v1/admin/orders/{number}", { params: { path: { number } } });
    if (data) setOrder(data);
    else setNotFound(true);
  }, [number]);
  useEffect(() => {
    void load();
  }, [load]);

  async function update(
    status: "confirmed" | "shipped" | "delivered" | "cancelled",
    extra: { trackingNumber?: string; note?: string } = {},
  ) {
    const { data, error, response } = await api.POST("/v1/admin/orders/{number}/status", {
      params: { path: { number } },
      body: { status, ...extra },
    });
    if (data) {
      setOrder(data);
      setFailure(null);
      setAction(null);
    } else setFailure(toFailure(error, response));
  }

  async function submitAction(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const value = String(f.get("value") ?? "").trim();
    if (action === "shipped") await update("shipped", value ? { trackingNumber: value } : {});
    if (action === "cancelled") await update("cancelled", { note: value });
    if (action === "refund") {
      const { data, error, response } = await api.POST("/v1/admin/orders/{number}/refund", {
        params: { path: { number } },
        body: { reason: value },
      });
      if (data) {
        setOrder(data);
        setAction(null);
      } else setFailure(toFailure(error, response));
    }
  }

  if (notFound) return <Alert variant="error">{t("notFound")}</Alert>;
  if (!order) return <Spinner label={t("loading")} />;
  return (
    <OrderDetail
      order={order}
      actions={
        <div className="grid gap-3">
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" size="sm">
              <Link href="/admin/orders">{t("allOrders")}</Link>
            </Button>
            {NEXT[order.status].map((s) =>
              s === "shipped" || s === "cancelled" ? (
                <Button
                  key={s}
                  size="sm"
                  variant={s === "cancelled" ? "ghost" : "default"}
                  onClick={() => setAction(s)}
                >
                  {t(`actions.${s}`)}
                </Button>
              ) : (
                <Button key={s} size="sm" onClick={() => void update(s)}>
                  {t(`actions.${s}`)}
                </Button>
              ),
            )}
            {order.paymentStatus === "paid" ? (
              <Button size="sm" variant="ghost" onClick={() => setAction("refund")}>
                {t("actions.refund")}
              </Button>
            ) : null}
          </div>
          {action ? (
            <form onSubmit={submitAction} className="grid max-w-md gap-2">
              {action === "shipped" ? (
                <Field id="value" label={t("trackingLabel")} hint={t("optional")}>
                  <Input id="value" name="value" dir="ltr" />
                </Field>
              ) : (
                <Field id="value" label={action === "refund" ? t("refundLabel") : t("cancelLabel")}>
                  <Textarea id="value" name="value" required minLength={1} maxLength={500} />
                </Field>
              )}
              <div className="flex gap-2">
                <Button type="submit" size="sm">
                  {t(`actions.${action}`)}
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={() => setAction(null)}>
                  {t("cancel")}
                </Button>
              </div>
            </form>
          ) : null}
          {failure ? <Alert variant="error">{errorMessage(failure)}</Alert> : null}
        </div>
      }
    />
  );
}

export function MyOrdersPage() {
  return (
    <section className="mx-auto max-w-4xl px-4 py-8">
      <RequireAuth>{() => <OrderList admin={false} />}</RequireAuth>
    </section>
  );
}

export function MyOrderPage({ number }: { number: string }) {
  return (
    <section className="mx-auto max-w-6xl px-4 py-8">
      <RequireAuth>{() => <MyOrder number={number} />}</RequireAuth>
    </section>
  );
}

export function AdminOrdersPage() {
  return <RequireAuth roles={["admin"]}>{() => <OrderList admin />}</RequireAuth>;
}

export function AdminOrderPage({ number }: { number: string }) {
  return <RequireAuth roles={["admin"]}>{() => <AdminOrder number={number} />}</RequireAuth>;
}
