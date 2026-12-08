"use client";

import { Badge, Button, Input, Spinner } from "@homecraft/ui";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { RequireAuth } from "@/components/auth/require-auth";
import { Link } from "@/i18n/navigation";
import type { Schemas } from "@/lib/api";
import { api } from "@/lib/auth/session";
import { formatPrice } from "@/lib/format";

type Summary = Schemas["ProductSummaryDto"];
type Status = Summary["status"];
const FILTERS: (Status | "all")[] = ["all", "draft", "published", "archived"];

export function StatusBadge({ status }: { status: Status }) {
  const t = useTranslations("adminCatalog.status");
  const tone = status === "published" ? "success" : status === "archived" ? "danger" : "warning";
  return (
    <Badge tone={tone} data-testid="product-status">
      {t(status)}
    </Badge>
  );
}

function List() {
  const t = useTranslations("adminCatalog");
  const locale = useLocale();
  const [status, setStatus] = useState<Status | "all">("all");
  const [q, setQ] = useState("");
  const [items, setItems] = useState<Summary[] | null>(null);

  useEffect(() => {
    const handle = setTimeout(() => {
      setItems(null);
      api
        .GET("/v1/admin/products", {
          params: {
            query: { pageSize: 100, ...(status !== "all" ? { status } : {}), ...(q ? { q } : {}) },
          },
        })
        .then(({ data }) => setItems(data?.items ?? []))
        .catch(() => setItems([]));
    }, 250);
    return () => clearTimeout(handle);
  }, [status, q]);

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{t("title")}</h1>
        <Button asChild>
          <Link href="/admin/products/new">{t("newProduct")}</Link>
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          placeholder={t("search")}
          aria-label={t("search")}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="max-w-xs"
        />
        <div role="tablist" aria-label={t("filter")} className="flex flex-wrap gap-1">
          {FILTERS.map((f) => (
            <button
              key={f}
              role="tab"
              aria-selected={f === status}
              onClick={() => setStatus(f)}
              className={`rounded-full px-3 py-1 text-sm ${f === status ? "bg-primary text-primary-foreground" : "bg-muted hover:bg-secondary"}`}
            >
              {f === "all" ? t("all") : t(`status.${f}`)}
            </button>
          ))}
        </div>
      </div>
      {!items ? (
        <Spinner label={t("loading")} />
      ) : items.length === 0 ? (
        <p className="text-muted-foreground">{t("empty")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" data-testid="product-table">
            <caption className="sr-only">{t("title")}</caption>
            <thead className="text-muted-foreground">
              <tr>
                <th className="py-2 text-start font-medium">{t("product")}</th>
                <th className="py-2 text-start font-medium">{t("category")}</th>
                <th className="py-2 text-start font-medium">{t("statusLabel")}</th>
                <th className="py-2 text-start font-medium">{t("variants")}</th>
                <th className="py-2 text-start font-medium">{t("models3d")}</th>
                <th className="py-2 text-start font-medium">{t("fromPrice")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {items.map((p) => (
                <tr key={p.id}>
                  <td className="py-2">
                    <Link
                      href={`/admin/products/${p.id}`}
                      className="font-medium text-primary hover:underline"
                    >
                      {locale === "ar" ? p.titleAr : p.titleEn}
                    </Link>
                  </td>
                  <td className="py-2">
                    {locale === "ar" ? p.category.nameAr : p.category.nameEn}
                  </td>
                  <td className="py-2">
                    <StatusBadge status={p.status} />
                  </td>
                  <td className="py-2">{p.variantCount}</td>
                  <td className="py-2">
                    {p.variantsWith3d}/{p.variantCount}
                  </td>
                  <td className="py-2">
                    {p.fromPriceMinor !== null ? formatPrice(p.fromPriceMinor, "AED", locale) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function AdminProductList() {
  return <RequireAuth roles={["admin"]}>{() => <List />}</RequireAuth>;
}
