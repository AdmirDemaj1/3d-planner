"use client";

import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  Field,
  Input,
  Spinner,
} from "@homecraft/ui";
import { formatLength } from "@homecraft/geometry";
import { useLocale, useTranslations } from "next-intl";
import dynamic from "next/dynamic";
import { type FormEvent, useEffect, useState } from "react";
import { API_URL, type ApiFailure, type Schemas, hasFieldError, toFailure } from "@/lib/api";
import { api } from "@/lib/auth/session";
import { useErrorMessage } from "@/lib/auth/use-error-message";
import { formatPrice, minorToMajorInput, parseMajorToMinor } from "@/lib/format";

// three.js only runs in the browser; load the viewer on the client.
const ProductViewer3D = dynamic(
  () => import("@/components/three/product-viewer-3d").then((m) => m.ProductViewer3D),
  { ssr: false, loading: () => <div className="h-80 w-full animate-pulse rounded-md bg-muted" /> },
);

type Variant = Schemas["VariantDto"];
type Asset = Schemas["AssetDto"];
export type VariantValues = Schemas["CreateVariantDto"];

interface Report {
  checks?: { code: string; ok: boolean; message: string }[];
  hints?: string[];
  output?: { bytes: number[]; triangles: number[] };
}

function mb(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

/** Create/edit form for a variant. Dimensions are entered in integer millimetres. */
export function VariantForm({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial?: Variant;
  submitLabel: string;
  onSubmit: (values: VariantValues) => Promise<ApiFailure | null>;
  onCancel?: () => void;
}) {
  const t = useTranslations("adminCatalog");
  const errorMessage = useErrorMessage();
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [priceError, setPriceError] = useState(false);
  const [pending, setPending] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const priceMinor = parseMajorToMinor(String(f.get("price")));
    setPriceError(priceMinor === null);
    if (priceMinor === null) return;
    const int = (name: string) =>
      String(f.get(name)).trim() === "" ? undefined : Number(f.get(name));
    const weightKg = String(f.get("weightKg")).trim();
    setPending(true);
    const result = await onSubmit({
      sku: String(f.get("sku")),
      nameEn: String(f.get("nameEn")),
      nameAr: String(f.get("nameAr")),
      priceMinor,
      currency: initial?.currency ?? "AED",
      stock: int("stock") ?? 0,
      widthMm: int("widthMm")!,
      depthMm: int("depthMm")!,
      heightMm: int("heightMm")!,
      ...(int("seatHeightMm") !== undefined ? { seatHeightMm: int("seatHeightMm")! } : {}),
      ...(weightKg ? { weightG: Math.round(Number(weightKg) * 1000) } : {}),
      ...(String(f.get("colour")).trim() ? { colour: String(f.get("colour")) } : {}),
      ...(String(f.get("material")).trim() ? { material: String(f.get("material")) } : {}),
    });
    setPending(false);
    setFailure(result);
    if (!result && !initial) form.reset();
  }

  const err = (field: string) => (hasFieldError(failure, field) ? t("invalidField") : undefined);
  const mmInput = (
    name: "widthMm" | "depthMm" | "heightMm" | "seatHeightMm",
    required: boolean,
  ) => (
    <Field id={`${initial?.id ?? "new"}-${name}`} label={t(`fields.${name}`)} error={err(name)}>
      <Input
        id={`${initial?.id ?? "new"}-${name}`}
        name={name}
        type="number"
        inputMode="numeric"
        min={1}
        max={20000}
        step={1}
        required={required}
        defaultValue={initial?.[name] ?? undefined}
      />
    </Field>
  );
  const id = (name: string) => `${initial?.id ?? "new"}-${name}`;

  return (
    <form
      onSubmit={submit}
      className="grid gap-4"
      data-testid={initial ? "variant-edit-form" : "variant-new-form"}
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <Field id={id("sku")} label={t("fields.sku")} error={err("sku")}>
          <Input id={id("sku")} name="sku" dir="ltr" required defaultValue={initial?.sku} />
        </Field>
        <Field id={id("nameEn")} label={t("fields.nameEn")}>
          <Input id={id("nameEn")} name="nameEn" dir="ltr" defaultValue={initial?.nameEn} />
        </Field>
        <Field id={id("nameAr")} label={t("fields.nameAr")}>
          <Input id={id("nameAr")} name="nameAr" dir="rtl" defaultValue={initial?.nameAr} />
        </Field>
        <Field
          id={id("price")}
          label={t("fields.price")}
          error={priceError ? t("priceInvalid") : err("priceMinor")}
        >
          <Input
            id={id("price")}
            name="price"
            inputMode="decimal"
            dir="ltr"
            required
            defaultValue={initial ? minorToMajorInput(initial.priceMinor) : undefined}
          />
        </Field>
        <Field id={id("stock")} label={t("fields.stock")} error={err("stock")}>
          <Input
            id={id("stock")}
            name="stock"
            type="number"
            min={0}
            step={1}
            required
            defaultValue={initial?.stock ?? 0}
          />
        </Field>
        <Field id={id("weightKg")} label={t("fields.weightKg")} hint={t("optional")}>
          <Input
            id={id("weightKg")}
            name="weightKg"
            type="number"
            min={0}
            step={0.1}
            defaultValue={initial?.weightG ? initial.weightG / 1000 : undefined}
          />
        </Field>
      </div>
      <fieldset className="grid gap-4 rounded-md border border-border p-4 sm:grid-cols-4">
        <legend className="px-1 text-sm font-medium">{t("dimensionsLegend")}</legend>
        {mmInput("widthMm", true)}
        {mmInput("depthMm", true)}
        {mmInput("heightMm", true)}
        {mmInput("seatHeightMm", false)}
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id={id("colour")} label={t("fields.colour")} hint={t("optional")}>
          <Input id={id("colour")} name="colour" defaultValue={initial?.colour ?? ""} />
        </Field>
        <Field id={id("material")} label={t("fields.material")} hint={t("optional")}>
          <Input id={id("material")} name="material" defaultValue={initial?.material ?? ""} />
        </Field>
      </div>
      {failure ? <Alert variant="error">{errorMessage(failure, { 409: "skuTaken" })}</Alert> : null}
      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          {submitLabel}
        </Button>
        {onCancel ? (
          <Button type="button" variant="ghost" onClick={onCancel}>
            {t("cancel")}
          </Button>
        ) : null}
      </div>
    </form>
  );
}

function AssetStatus({ asset }: { asset: Asset }) {
  const t = useTranslations("adminCatalog.assets");
  const tone =
    asset.status === "ready" ? "success" : asset.status === "processing" ? "warning" : "danger";
  const report = (asset.report ?? {}) as Report;
  return (
    <div className="grid gap-2 text-sm" data-testid="asset-status">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={tone} data-testid="asset-status-badge">
          {t(`status.${asset.status}`)}
        </Badge>
        {asset.measuredMm ? (
          <span className="text-muted-foreground" dir="ltr">
            {t("measured")}: {asset.measuredMm.width} × {asset.measuredMm.depth} ×{" "}
            {asset.measuredMm.height} mm
          </span>
        ) : null}
        {asset.optimizedBytes ? (
          <span className="text-muted-foreground">
            {t("optimized")}: {mb(asset.optimizedBytes)}
          </span>
        ) : null}
      </div>
      {asset.status === "processing" ? <Spinner label={t("processing")} /> : null}
      {asset.error ? (
        <Alert variant="error" data-testid="asset-error">
          <span dir="ltr">{asset.error}</span>
          {report.hints?.length ? (
            <ul className="mt-2 list-disc ps-5">
              {report.hints.map((h) => (
                <li key={h} dir="ltr">
                  {h}
                </li>
              ))}
            </ul>
          ) : null}
        </Alert>
      ) : null}
      {report.checks?.length ? (
        <details>
          <summary className="cursor-pointer text-muted-foreground">{t("report")}</summary>
          <ul className="mt-2 grid gap-1" dir="ltr">
            {report.checks.map((c) => (
              <li key={c.code}>
                {c.ok ? "✓" : "✗"} {c.message}
              </li>
            ))}
            {report.output ? (
              <li>
                LODs: {report.output.bytes.map(mb).join(" / ")} ·{" "}
                {report.output.triangles.join(" / ")} triangles
              </li>
            ) : null}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

/** One variant: summary, 3D preview with dimensions, model upload and processing report. */
export function VariantPanel({
  variant,
  onChanged,
}: {
  variant: Variant;
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations("adminCatalog");
  const locale = useLocale();
  const errorMessage = useErrorMessage();
  const [editing, setEditing] = useState(false);
  const [uploadFailure, setUploadFailure] = useState<ApiFailure | null>(null);
  const [polling, setPolling] = useState<string | null>(
    variant.latestAsset?.status === "processing" ? variant.latestAsset.id : null,
  );

  // Poll the latest upload until the worker has finished.
  useEffect(() => {
    if (!polling) return;
    let cancelled = false;
    const tick = async () => {
      const { data } = await api.GET("/v1/admin/assets/{id}", {
        params: { path: { id: polling } },
      });
      if (cancelled) return;
      if (data && data.status !== "processing") {
        setPolling(null);
        await onChanged();
      } else setTimeout(tick, 1500);
    };
    const handle = setTimeout(tick, 1000);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [polling, onChanged]);

  async function upload(file: File) {
    setUploadFailure(null);
    const form = new FormData();
    form.append("model", file);
    const { data, error, response } = await api.POST("/v1/admin/variants/{id}/model", {
      params: { path: { id: variant.id } },
      body: {} as never,
      bodySerializer: () => form,
    });
    if (data) {
      await onChanged();
      setPolling(data.id);
    } else setUploadFailure(toFailure(error, response));
  }

  async function remove() {
    if (!window.confirm(t("confirmDeleteVariant"))) return;
    await api.DELETE("/v1/admin/variants/{id}", { params: { path: { id: variant.id } } });
    await onChanged();
  }

  const dims = { width: variant.widthMm, depth: variant.depthMm, height: variant.heightMm };
  const modelPath = variant.activeAsset?.lodUrls[0];
  const latest = variant.latestAsset;

  return (
    <Card data-testid="variant-panel">
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold">
            {(locale === "ar" ? variant.nameAr : variant.nameEn) || variant.sku}{" "}
            <span className="text-sm font-normal text-muted-foreground" dir="ltr">
              {variant.sku}
            </span>
          </h3>
          <p className="text-sm text-muted-foreground" dir="ltr" data-testid="variant-dimensions">
            {formatLength(variant.widthMm, "cm")} × {formatLength(variant.depthMm, "cm")} ×{" "}
            {formatLength(variant.heightMm, "cm")}
          </p>
          <p className="text-sm">
            {formatPrice(variant.priceMinor, variant.currency, locale)} ·{" "}
            {t("inStock", { count: variant.stock })}
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => setEditing((e) => !e)}>
            {editing ? t("cancel") : t("edit")}
          </Button>
          <Button variant="ghost" size="sm" onClick={remove}>
            {t("delete")}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="grid gap-4 lg:grid-cols-2">
        {editing ? (
          <div className="lg:col-span-2">
            <VariantForm
              initial={variant}
              submitLabel={t("saveVariant")}
              onCancel={() => setEditing(false)}
              onSubmit={async (values) => {
                const { data, error, response } = await api.PATCH("/v1/admin/variants/{id}", {
                  params: { path: { id: variant.id } },
                  body: values,
                });
                if (!data) return toFailure(error, response);
                setEditing(false);
                await onChanged();
                const updated = data.variants.find((v) => v.id === variant.id);
                if (updated?.latestAsset?.status === "processing")
                  setPolling(updated.latestAsset.id);
                return null;
              }}
            />
          </div>
        ) : null}
        <div className="grid gap-2">
          <ProductViewer3D
            modelUrl={modelPath ? `${API_URL}${modelPath}` : null}
            dimensionsMm={dims}
            label={t("viewerLabel", { sku: variant.sku })}
          />
          {!modelPath ? (
            <p className="text-xs text-muted-foreground">{t("placeholderNote")}</p>
          ) : null}
        </div>
        <div className="grid content-start gap-3">
          <Field
            id={`model-${variant.id}`}
            label={t("assets.upload")}
            hint={t("assets.uploadHint")}
          >
            <Input
              id={`model-${variant.id}`}
              type="file"
              accept=".glb,model/gltf-binary"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void upload(file);
                e.target.value = "";
              }}
            />
          </Field>
          {uploadFailure ? (
            <Alert variant="error">{errorMessage(uploadFailure, { 415: "glbOnly" })}</Alert>
          ) : null}
          {latest ? (
            <AssetStatus asset={latest} />
          ) : (
            <p className="text-sm text-muted-foreground">{t("assets.none")}</p>
          )}
          {latest &&
          variant.activeAsset &&
          latest.id !== variant.activeAsset.id &&
          latest.status !== "processing" ? (
            <p className="text-xs text-muted-foreground">{t("assets.previousKept")}</p>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
