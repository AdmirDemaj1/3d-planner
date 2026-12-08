"use client";

import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Field,
  Spinner,
  Textarea,
} from "@homecraft/ui";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { RequireAuth } from "@/components/auth/require-auth";
import { VendorStatusBadge, countryName } from "@/components/vendor/vendor-status-badge";
import { Link } from "@/i18n/navigation";
import { type ApiFailure, type Schemas, toFailure } from "@/lib/api";
import { api } from "@/lib/auth/session";
import { useErrorMessage } from "@/lib/auth/use-error-message";

type Vendor = Schemas["VendorDto"];
type Status = Vendor["status"];
const STATUSES: Status[] = ["pending", "approved", "suspended", "rejected"];

function Queue() {
  const t = useTranslations("adminVendors");
  const ts = useTranslations("vendorStatus");
  const format = useFormatter();
  const locale = useLocale();
  const [status, setStatus] = useState<Status>("pending");
  const [items, setItems] = useState<Vendor[] | null>(null);
  const [total, setTotal] = useState(0);

  useEffect(() => {
    setItems(null);
    api
      .GET("/v1/admin/vendors", { params: { query: { status, pageSize: 50 } } })
      .then(({ data }) => {
        setItems(data?.items ?? []);
        setTotal(data?.total ?? 0);
      })
      .catch(() => setItems([]));
  }, [status]);

  return (
    <div className="grid gap-4">
      <h1 className="text-2xl font-semibold">{t("title")}</h1>
      <div role="tablist" aria-label={t("filter")} className="flex flex-wrap gap-2">
        {STATUSES.map((s) => (
          <button
            key={s}
            role="tab"
            aria-selected={s === status}
            onClick={() => setStatus(s)}
            className={`rounded-full px-3 py-1 text-sm ${s === status ? "bg-primary text-primary-foreground" : "bg-muted hover:bg-secondary"}`}
          >
            {ts(s)}
          </button>
        ))}
      </div>
      {!items ? (
        <Spinner label={t("loading")} />
      ) : items.length === 0 ? (
        <p className="text-muted-foreground" data-testid="queue-empty">
          {t("empty")}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" data-testid="vendor-queue">
            <caption className="sr-only">{t("title")}</caption>
            <thead className="text-start text-muted-foreground">
              <tr>
                <th className="py-2 text-start font-medium">{t("company")}</th>
                <th className="py-2 text-start font-medium">{t("country")}</th>
                <th className="py-2 text-start font-medium">{t("applicant")}</th>
                <th className="py-2 text-start font-medium">{t("submitted")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {items.map((v) => (
                <tr key={v.id}>
                  <td className="py-2">
                    <Link
                      href={`/admin/vendors/${v.id}`}
                      className="font-medium text-primary hover:underline"
                    >
                      {v.legalName}
                    </Link>
                  </td>
                  <td className="py-2">{countryName(v.country, locale)}</td>
                  <td className="py-2">{v.applicant?.email ?? "—"}</td>
                  <td className="py-2">
                    {format.dateTime(new Date(v.createdAt), { dateStyle: "medium" })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-muted-foreground">{t("total", { total })}</p>
        </div>
      )}
    </div>
  );
}

function LicencePreview({ vendorId }: { vendorId: string }) {
  const t = useTranslations("adminVendors");
  const [file, setFile] = useState<{ url: string; type: string } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let url: string | null = null;
    api
      .GET("/v1/admin/vendors/{id}/trade-licence", {
        params: { path: { id: vendorId } },
        parseAs: "blob",
      })
      .then(({ data }) => {
        if (!data) return setFailed(true);
        const blob = data as Blob;
        url = URL.createObjectURL(blob);
        setFile({ url, type: blob.type });
      })
      .catch(() => setFailed(true));
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [vendorId]);

  if (failed) return <Alert variant="error">{t("licenceFailed")}</Alert>;
  if (!file) return <Spinner label={t("loading")} />;
  return (
    <div className="grid gap-2">
      {file.type === "application/pdf" ? (
        <iframe
          src={file.url}
          title={t("licence")}
          className="h-96 w-full rounded border border-border"
        />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- blob URL of a private document
        <img
          src={file.url}
          alt={t("licence")}
          className="max-h-96 rounded border border-border object-contain"
        />
      )}
      <a
        href={file.url}
        target="_blank"
        rel="noreferrer"
        className="text-sm text-primary hover:underline"
      >
        {t("openLicence")}
      </a>
    </div>
  );
}

function Detail({ id }: { id: string }) {
  const t = useTranslations("adminVendors");
  const locale = useLocale();
  const format = useFormatter();
  const errorMessage = useErrorMessage();
  const [vendor, setVendor] = useState<Vendor | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [mode, setMode] = useState<"reject" | "suspend" | null>(null);

  const load = useCallback(async () => {
    const { data } = await api.GET("/v1/admin/vendors/{id}", { params: { path: { id } } });
    if (data) setVendor(data);
    else setNotFound(true);
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function approve() {
    const { data, error, response } = await api.POST("/v1/admin/vendors/{id}/approve", {
      params: { path: { id } },
    });
    if (data) {
      setVendor(data);
      setFailure(null);
    } else setFailure(toFailure(error, response));
  }

  async function decide(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!mode) return;
    const reason = String(new FormData(e.currentTarget).get("reason"));
    const path =
      mode === "reject" ? "/v1/admin/vendors/{id}/reject" : "/v1/admin/vendors/{id}/suspend";
    const { data, error, response } = await api.POST(path, {
      params: { path: { id } },
      body: { reason },
    });
    if (data) {
      setVendor(data);
      setMode(null);
      setFailure(null);
    } else setFailure(toFailure(error, response));
  }

  if (notFound) return <Alert variant="error">{t("notFound")}</Alert>;
  if (!vendor) return <Spinner label={t("loading")} />;

  const rows: [string, string][] = [
    [t("legalName"), vendor.legalName],
    [t("tradeName"), vendor.tradeName ?? "—"],
    [t("country"), countryName(vendor.country, locale)],
    [t("licenceNumber"), vendor.tradeLicenceNumber],
    [t("licenceExpiry"), vendor.tradeLicenceExpiry ?? "—"],
    [t("payoutCountry"), countryName(vendor.payoutCountry, locale)],
    [t("contactPhone"), vendor.contactPhone],
    [
      t("applicant"),
      vendor.applicant ? `${vendor.applicant.name ?? ""} <${vendor.applicant.email}>` : "—",
    ],
    [
      t("submitted"),
      format.dateTime(new Date(vendor.createdAt), { dateStyle: "medium", timeStyle: "short" }),
    ],
  ];

  return (
    <div className="grid gap-6">
      <Link href="/admin/vendors" className="text-sm text-primary hover:underline">
        {t("backToQueue")}
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">{vendor.legalName}</h1>
        <VendorStatusBadge status={vendor.status} />
      </div>
      {vendor.rejectionReason ? (
        <Alert variant="warning">
          {t("reason")}: {vendor.rejectionReason}
        </Alert>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{t("details")}</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-2 text-sm">
              {rows.map(([k, v]) => (
                <div key={k} className="grid grid-cols-[10rem_1fr] gap-2">
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd dir="auto">{v}</dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>{t("licence")}</CardTitle>
          </CardHeader>
          <CardContent>
            <LicencePreview vendorId={vendor.id} />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t("decision")}</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4">
          <div className="flex flex-wrap gap-2">
            {vendor.status === "pending" || vendor.status === "suspended" ? (
              <Button onClick={approve}>
                {vendor.status === "suspended" ? t("reinstate") : t("approve")}
              </Button>
            ) : null}
            {vendor.status === "pending" ? (
              <Button variant="outline" onClick={() => setMode("reject")}>
                {t("reject")}
              </Button>
            ) : null}
            {vendor.status === "approved" ? (
              <Button variant="outline" onClick={() => setMode("suspend")}>
                {t("suspend")}
              </Button>
            ) : null}
          </div>
          {mode ? (
            <form onSubmit={decide} className="grid gap-3 sm:max-w-lg">
              <Field id="reason" label={t("reasonLabel")} hint={t("reasonHint")}>
                <Textarea id="reason" name="reason" required minLength={3} maxLength={500} />
              </Field>
              <div className="flex gap-2">
                <Button type="submit">
                  {mode === "reject" ? t("confirmReject") : t("confirmSuspend")}
                </Button>
                <Button type="button" variant="ghost" onClick={() => setMode(null)}>
                  {t("cancel")}
                </Button>
              </div>
            </form>
          ) : null}
          {failure ? <Alert variant="error">{errorMessage(failure)}</Alert> : null}
        </CardContent>
      </Card>
    </div>
  );
}

export function VendorQueue() {
  return <RequireAuth roles={["admin"]}>{() => <Queue />}</RequireAuth>;
}

export function VendorDetail({ id }: { id: string }) {
  return <RequireAuth roles={["admin"]}>{() => <Detail id={id} />}</RequireAuth>;
}
