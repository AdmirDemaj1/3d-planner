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
} from "@homecraft/ui";
import { useLocale, useTranslations } from "next-intl";
import { type FormEvent, useState } from "react";
import { RequireAuth } from "@/components/auth/require-auth";
import { Link } from "@/i18n/navigation";
import { type ApiFailure, type Me, hasFieldError, toFailure } from "@/lib/api";
import { api, setUser } from "@/lib/auth/session";
import { useErrorMessage } from "@/lib/auth/use-error-message";
import { COUNTRY_CODES, VendorStatusBadge, countryName } from "./vendor-status-badge";

const MAX_BYTES = 10 * 1024 * 1024;
const ACCEPT = ".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg";

interface Draft {
  legalName: string;
  tradeName: string;
  country: string;
  tradeLicenceNumber: string;
  tradeLicenceExpiry: string;
  payoutCountry: string;
  contactPhone: string;
  file: File | null;
}

const EMPTY: Draft = {
  legalName: "",
  tradeName: "",
  country: "AE",
  tradeLicenceNumber: "",
  tradeLicenceExpiry: "",
  payoutCountry: "AE",
  contactPhone: "",
  file: null,
};

const STEPS = ["company", "licence", "payout"] as const;

function CountrySelect({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const locale = useLocale();
  const options = [...COUNTRY_CODES]
    .map((code) => ({ code, name: countryName(code, locale) }))
    .sort((a, b) => a.name.localeCompare(b.name, locale));
  return (
    <Select id={id} name={id} value={value} onChange={(e) => onChange(e.target.value)} required>
      {options.map((o) => (
        <option key={o.code} value={o.code}>
          {o.name}
        </option>
      ))}
    </Select>
  );
}

function Wizard({ user }: { user: Me }) {
  const t = useTranslations("vendorApply");
  const locale = useLocale();
  const errorMessage = useErrorMessage();
  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [fileError, setFileError] = useState<string | null>(null);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [pending, setPending] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));
  const existing = user.vendor;

  if (submitted || (existing && existing.status !== "rejected")) {
    const vendor = existing;
    return (
      <Card>
        <CardHeader>
          <CardTitle>{submitted ? t("submittedTitle") : t("alreadyTitle")}</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3">
          {vendor ? (
            <div className="flex items-center gap-2">
              <span className="font-medium">{vendor.tradeName ?? vendor.legalName}</span>
              <VendorStatusBadge status={vendor.status} />
            </div>
          ) : null}
          <p className="text-sm">{t("submittedBody")}</p>
          <Button asChild variant="outline" className="justify-self-start">
            <Link href="/account">{t("goToAccount")}</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  function next(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (STEPS[step] === "licence") {
      if (!draft.file) return setFileError(t("fileRequired"));
      if (draft.file.size > MAX_BYTES) return setFileError(t("fileTooLarge"));
    }
    setStep((s) => s + 1);
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!draft.file) return setStep(1);
    setPending(true);
    setFailure(null);
    try {
      const form = new FormData();
      for (const [key, value] of Object.entries(draft)) {
        if (key !== "file" && typeof value === "string" && value.trim() !== "")
          form.append(key, value.trim());
      }
      form.append("tradeLicence", draft.file);
      const { data, error, response } = await api.POST("/v1/vendor-applications", {
        // The generated type describes the multipart fields; the real body is the FormData above.
        body: {} as never,
        bodySerializer: () => form,
      });
      if (data) {
        const me = await api.GET("/v1/me");
        if (me.data) setUser(me.data);
        setSubmitted(true);
      } else {
        const f = toFailure(error, response);
        setFailure(f);
        // Send the user back to the step that holds the first invalid field.
        const firstField = f.fields[0]?.field;
        if (
          firstField &&
          [
            "legalName",
            "tradeName",
            "country",
            "tradeLicenceNumber",
            "tradeLicenceExpiry",
          ].includes(firstField)
        )
          setStep(0);
        if (response.status === 413 || response.status === 415) setStep(1);
      }
    } catch {
      setFailure(toFailure(null));
    } finally {
      setPending(false);
    }
  }

  const fieldError = (field: string) =>
    hasFieldError(failure, field) ? t("invalidField") : undefined;
  const isLast = step === STEPS.length - 1;

  return (
    <Card>
      <CardHeader>
        <ol className="flex flex-wrap gap-2 text-xs" aria-label={t("progress")}>
          {STEPS.map((s, i) => (
            <li
              key={s}
              aria-current={i === step ? "step" : undefined}
              className={`rounded-full px-3 py-1 ${i === step ? "bg-primary text-primary-foreground" : "bg-muted"}`}
            >
              {i + 1}. {t(`steps.${s}`)}
            </li>
          ))}
        </ol>
        <CardTitle className="mt-3">{t(`steps.${STEPS[step]}`)}</CardTitle>
      </CardHeader>
      <CardContent>
        {existing?.status === "rejected" ? (
          <Alert variant="warning" className="mb-4">
            {t("reapplyNote")}
          </Alert>
        ) : null}
        <form onSubmit={isLast ? submit : next} className="grid gap-4">
          {STEPS[step] === "company" ? (
            <>
              <Field id="legalName" label={t("legalName")} error={fieldError("legalName")}>
                <Input
                  id="legalName"
                  value={draft.legalName}
                  onChange={(e) => set("legalName", e.target.value)}
                  required
                  minLength={2}
                  maxLength={200}
                />
              </Field>
              <Field id="tradeName" label={t("tradeName")} hint={t("optional")}>
                <Input
                  id="tradeName"
                  value={draft.tradeName}
                  onChange={(e) => set("tradeName", e.target.value)}
                  maxLength={200}
                />
              </Field>
              <Field id="country" label={t("country")} error={fieldError("country")}>
                <CountrySelect
                  id="country"
                  value={draft.country}
                  onChange={(v) => set("country", v)}
                />
              </Field>
              <Field
                id="tradeLicenceNumber"
                label={t("licenceNumber")}
                error={fieldError("tradeLicenceNumber")}
              >
                <Input
                  id="tradeLicenceNumber"
                  value={draft.tradeLicenceNumber}
                  onChange={(e) => set("tradeLicenceNumber", e.target.value)}
                  required
                  maxLength={64}
                />
              </Field>
              <Field
                id="tradeLicenceExpiry"
                label={t("licenceExpiry")}
                hint={t("optional")}
                error={fieldError("tradeLicenceExpiry")}
              >
                <Input
                  id="tradeLicenceExpiry"
                  type="date"
                  value={draft.tradeLicenceExpiry}
                  onChange={(e) => set("tradeLicenceExpiry", e.target.value)}
                />
              </Field>
            </>
          ) : null}

          {STEPS[step] === "licence" ? (
            <Field
              id="tradeLicence"
              label={t("licenceFile")}
              hint={t("licenceFileHint")}
              error={fileError ?? undefined}
            >
              <Input
                id="tradeLicence"
                type="file"
                accept={ACCEPT}
                onChange={(e) => {
                  setFileError(null);
                  set("file", e.target.files?.[0] ?? null);
                }}
              />
              {draft.file ? (
                <p className="text-xs text-muted-foreground">{draft.file.name}</p>
              ) : null}
            </Field>
          ) : null}

          {STEPS[step] === "payout" ? (
            <>
              <Field
                id="payoutCountry"
                label={t("payoutCountry")}
                hint={t("payoutHint")}
                error={fieldError("payoutCountry")}
              >
                <CountrySelect
                  id="payoutCountry"
                  value={draft.payoutCountry}
                  onChange={(v) => set("payoutCountry", v)}
                />
              </Field>
              <Field
                id="contactPhone"
                label={t("contactPhone")}
                hint={t("phoneHint")}
                error={fieldError("contactPhone")}
              >
                <Input
                  id="contactPhone"
                  type="tel"
                  dir="ltr"
                  value={draft.contactPhone}
                  onChange={(e) => set("contactPhone", e.target.value)}
                  required
                  placeholder="+971 50 123 4567"
                />
              </Field>
              <dl
                className="grid gap-1 rounded-md bg-muted p-4 text-sm"
                data-testid="application-summary"
              >
                <div className="flex justify-between gap-4">
                  <dt>{t("legalName")}</dt>
                  <dd className="font-medium">{draft.legalName}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt>{t("country")}</dt>
                  <dd>{countryName(draft.country, locale)}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt>{t("licenceNumber")}</dt>
                  <dd>{draft.tradeLicenceNumber}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt>{t("licenceFile")}</dt>
                  <dd>{draft.file?.name}</dd>
                </div>
              </dl>
            </>
          ) : null}

          {failure && !failure.fields.length ? (
            <Alert variant="error">{errorMessage(failure)}</Alert>
          ) : null}
          {failure && failure.fields.length ? (
            <Alert variant="error">{t("fixFields")}</Alert>
          ) : null}

          <div className="flex justify-between gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={step === 0}
              onClick={() => setStep((s) => s - 1)}
            >
              {t("back")}
            </Button>
            <Button type="submit" disabled={pending}>
              {isLast ? (pending ? t("submitting") : t("submit")) : t("next")}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

export function ApplyWizard() {
  const t = useTranslations("vendorApply");
  return (
    <RequireAuth>
      {(user) => (
        <div className="mx-auto grid max-w-2xl gap-4">
          <h1 className="text-2xl font-semibold">{t("title")}</h1>
          <p className="text-muted-foreground">{t("intro")}</p>
          <Wizard user={user} />
        </div>
      )}
    </RequireAuth>
  );
}
