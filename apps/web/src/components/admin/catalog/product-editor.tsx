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
} from "@homecraft/ui";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { RequireAuth } from "@/components/auth/require-auth";
import { Link, useRouter } from "@/i18n/navigation";
import { API_URL, type ApiFailure, type Schemas, toFailure } from "@/lib/api";
import { api } from "@/lib/auth/session";
import { useErrorMessage } from "@/lib/auth/use-error-message";
import { ProductForm } from "./product-form";
import { StatusBadge } from "./product-list";
import { VariantForm, VariantPanel } from "./variant-panel";

type Product = Schemas["ProductDto"];

function StatusControl({
  product,
  onChanged,
}: {
  product: Product;
  onChanged: (p: Product) => void;
}) {
  const t = useTranslations("adminCatalog");
  const errorMessage = useErrorMessage();
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  async function change(status: Product["status"]) {
    const { data, error, response } = await api.PATCH("/v1/admin/products/{id}", {
      params: { path: { id: product.id } },
      body: { status },
    });
    if (data) {
      setFailure(null);
      onChanged(data);
    } else setFailure(toFailure(error, response));
  }
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge status={product.status} />
        <Field id="status" label={t("statusLabel")}>
          <Select
            id="status"
            value={product.status}
            onChange={(e) => void change(e.target.value as Product["status"])}
            className="w-44"
          >
            {(["draft", "published", "archived"] as const).map((s) => (
              <option key={s} value={s}>
                {t(`status.${s}`)}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {failure ? (
        <Alert variant="error">{errorMessage(failure, { 400: "publishNeedsVariant" })}</Alert>
      ) : null}
    </div>
  );
}

function MediaSection({
  product,
  onChanged,
}: {
  product: Product;
  onChanged: (p: Product) => void;
}) {
  const t = useTranslations("adminCatalog");
  const errorMessage = useErrorMessage();
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  async function upload(file: File) {
    const form = new FormData();
    form.append("image", file);
    const { data, error, response } = await api.POST("/v1/admin/products/{id}/media", {
      params: { path: { id: product.id } },
      body: {} as never,
      bodySerializer: () => form,
    });
    if (data) {
      setFailure(null);
      onChanged(data);
    } else setFailure(toFailure(error, response));
  }
  async function remove(id: string) {
    await api.DELETE("/v1/admin/media/{id}", { params: { path: { id } } });
    const { data } = await api.GET("/v1/admin/products/{id}", {
      params: { path: { id: product.id } },
    });
    if (data) onChanged(data);
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("media")}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        {product.media.length ? (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {product.media.map((m) => (
              <li key={m.id} className="grid gap-1">
                {/* eslint-disable-next-line @next/next/no-img-element -- API-hosted image, not optimisable by next/image yet */}
                <img
                  src={`${API_URL}${m.url}`}
                  alt={m.altEn}
                  className="aspect-square rounded-md object-cover"
                />
                <Button variant="ghost" size="sm" onClick={() => void remove(m.id)}>
                  {t("delete")}
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{t("noMedia")}</p>
        )}
        <Field id="media-upload" label={t("addImage")} hint={t("imageHint")}>
          <Input
            id="media-upload"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void upload(file);
              e.target.value = "";
            }}
          />
        </Field>
        {failure ? <Alert variant="error">{errorMessage(failure)}</Alert> : null}
      </CardContent>
    </Card>
  );
}

function Editor({ id }: { id: string }) {
  const t = useTranslations("adminCatalog");
  const locale = useLocale();
  const [product, setProduct] = useState<Product | null>(null);
  const [notFound, setNotFound] = useState(false);

  const reload = useCallback(async () => {
    const { data } = await api.GET("/v1/admin/products/{id}", { params: { path: { id } } });
    if (data) setProduct(data);
    else setNotFound(true);
  }, [id]);

  useEffect(() => {
    void reload();
  }, [reload]);

  if (notFound) return <Alert variant="error">{t("notFound")}</Alert>;
  if (!product) return <Spinner label={t("loading")} />;

  return (
    <div className="grid gap-6">
      <Link href="/admin/products" className="text-sm text-primary hover:underline">
        {t("backToList")}
      </Link>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">
            {locale === "ar" ? product.titleAr : product.titleEn}
          </h1>
          <p className="text-sm text-muted-foreground" dir="ltr">
            /{product.slug} · {t(`placements.${product.effectivePlacement}`)}
          </p>
        </div>
        <StatusControl product={product} onChanged={setProduct} />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t("details")}</CardTitle>
        </CardHeader>
        <CardContent>
          <ProductForm
            key={product.updatedAt}
            initial={product}
            submitLabel={t("save")}
            onSubmit={async (values) => {
              const { data, error, response } = await api.PATCH("/v1/admin/products/{id}", {
                params: { path: { id: product.id } },
                body: values,
              });
              if (!data) return toFailure(error, response);
              setProduct(data);
              return null;
            }}
          />
        </CardContent>
      </Card>

      <section className="grid gap-4" aria-labelledby="variants-heading">
        <h2 id="variants-heading" className="text-xl font-semibold">
          {t("variantsTitle")}
        </h2>
        {product.variants.length === 0 ? (
          <p className="text-muted-foreground">{t("noVariants")}</p>
        ) : null}
        {product.variants.map((v) => (
          <VariantPanel key={v.id} variant={v} onChanged={reload} />
        ))}
        <Card>
          <CardHeader>
            <CardTitle>{t("addVariant")}</CardTitle>
          </CardHeader>
          <CardContent>
            <VariantForm
              submitLabel={t("addVariant")}
              onSubmit={async (values) => {
                const { data, error, response } = await api.POST(
                  "/v1/admin/products/{id}/variants",
                  {
                    params: { path: { id: product.id } },
                    body: values,
                  },
                );
                if (!data) return toFailure(error, response);
                setProduct(data);
                return null;
              }}
            />
          </CardContent>
        </Card>
      </section>

      <MediaSection product={product} onChanged={setProduct} />
    </div>
  );
}

function NewProduct() {
  const t = useTranslations("adminCatalog");
  const router = useRouter();
  return (
    <div className="grid max-w-3xl gap-4">
      <Link href="/admin/products" className="text-sm text-primary hover:underline">
        {t("backToList")}
      </Link>
      <h1 className="text-2xl font-semibold">{t("newProduct")}</h1>
      <ProductForm
        submitLabel={t("create")}
        onSubmit={async (values) => {
          const { data, error, response } = await api.POST("/v1/admin/products", { body: values });
          if (!data) return toFailure(error, response);
          router.push(`/admin/products/${data.id}`);
          return null;
        }}
      />
    </div>
  );
}

export function AdminProductEditor({ id }: { id: string }) {
  return <RequireAuth roles={["admin"]}>{() => <Editor id={id} />}</RequireAuth>;
}

export function AdminNewProduct() {
  return <RequireAuth roles={["admin"]}>{() => <NewProduct />}</RequireAuth>;
}
