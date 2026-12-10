"use client";

import { Button } from "@homecraft/ui";
import { type DisplayUnit, formatLength } from "@homecraft/geometry";
import { useLocale, useTranslations } from "next-intl";
import dynamic from "next/dynamic";
import { useState } from "react";
import { AddToCart } from "@/components/cart/add-to-cart";
import { FavouriteButton } from "@/components/favourites/favourites";
import { API_URL, type Schemas } from "@/lib/api";
import { formatPrice } from "@/lib/format";

const ProductViewer3D = dynamic(
  () => import("@/components/three/product-viewer-3d").then((m) => m.ProductViewer3D),
  {
    ssr: false,
    loading: () => <div className="aspect-square w-full animate-pulse rounded-md bg-muted" />,
  },
);

type Product = Schemas["PublicProductDto"];

function Gallery({ product, title }: { product: Product; title: string }) {
  const [index, setIndex] = useState(0);
  const media = product.media;
  if (media.length === 0) return null;
  const current = media[Math.min(index, media.length - 1)]!;
  return (
    <div className="grid gap-2" data-testid="gallery">
      {/* eslint-disable-next-line @next/next/no-img-element -- API-hosted image */}
      <img
        src={`${API_URL}${current.url}`}
        alt={current.altEn || title}
        className="aspect-square w-full rounded-md object-cover"
      />
      {media.length > 1 ? (
        <div className="flex gap-2 overflow-x-auto">
          {media.map((m, i) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setIndex(i)}
              aria-label={`${i + 1} / ${media.length}`}
              aria-pressed={i === index}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- API-hosted image */}
              <img
                src={`${API_URL}${m.url}`}
                alt=""
                className={`size-16 rounded object-cover ${i === index ? "ring-2 ring-primary" : ""}`}
              />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** Interactive part of the product page: variant choice drives price, stock, dimensions and the 3D view. */
export function ProductDetail({ product }: { product: Product }) {
  const t = useTranslations("store");
  const locale = useLocale();
  const [variantId, setVariantId] = useState(product.variants[0]?.id);
  const [unit, setUnit] = useState<DisplayUnit>("cm");
  const variant = product.variants.find((v) => v.id === variantId) ?? product.variants[0];
  const title = locale === "ar" ? product.titleAr : product.titleEn;
  const description = locale === "ar" ? product.descriptionAr : product.descriptionEn;
  if (!variant) return null;

  const dims = { width: variant.widthMm, depth: variant.depthMm, height: variant.heightMm };
  const rows: [string, number | null][] = [
    [t("width"), variant.widthMm],
    [t("depth"), variant.depthMm],
    [t("height"), variant.heightMm],
    [t("seatHeight"), variant.seatHeightMm],
  ];

  return (
    <div className="grid gap-10 md:grid-cols-2">
      <div className="grid content-start gap-4">
        <ProductViewer3D
          className="aspect-square w-full overflow-hidden rounded-md bg-muted"
          modelUrl={variant.modelUrls[0] ? `${API_URL}${variant.modelUrls[0]}` : null}
          dimensionsMm={dims}
          unit={unit}
          label={t("viewerLabel", { title })}
        />
        {variant.modelUrls.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t("noModelYet")}</p>
        ) : null}
        <Gallery product={product} title={title} />
      </div>

      <div className="grid content-start gap-6">
        <div>
          {product.brand ? <p className="text-sm text-muted-foreground">{product.brand}</p> : null}
          <div className="flex items-start justify-between gap-3">
            <h1 className="text-3xl font-semibold">{title}</h1>
            <FavouriteButton productId={product.id} size="md" />
          </div>
          <p className="mt-3 text-2xl font-semibold" data-testid="product-price">
            {formatPrice(variant.priceMinor, variant.currency, locale)}
          </p>
          <p
            className={`mt-1 text-sm ${variant.stock > 0 ? "text-emerald-800" : "text-red-700"}`}
            data-testid="product-stock"
          >
            {variant.stock > 0 ? t("inStockCount", { count: variant.stock }) : t("outOfStock")}
          </p>
        </div>

        {product.variants.length > 1 ? (
          <fieldset className="grid gap-2">
            <legend className="text-sm font-medium">{t("chooseVariant")}</legend>
            <div className="flex flex-wrap gap-2">
              {product.variants.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  aria-pressed={v.id === variant.id}
                  onClick={() => setVariantId(v.id)}
                  className={`rounded-md border px-3 py-2 text-sm ${v.id === variant.id ? "border-primary bg-primary/10" : "border-border hover:bg-muted"}`}
                >
                  {(locale === "ar" ? v.nameAr : v.nameEn) || v.sku}
                </button>
              ))}
            </div>
          </fieldset>
        ) : null}

        <AddToCart key={variant.id} variantId={variant.id} stock={variant.stock} />
        <div className="grid gap-1">
          <Button
            variant="outline"
            disabled
            title={t("designComingSoon")}
            className="justify-self-start"
          >
            {t("addToDesign")}
          </Button>
          <p className="text-xs text-muted-foreground">{t("designComingSoon")}</p>
        </div>

        <section aria-labelledby="dims-heading" className="grid gap-2">
          <div className="flex items-center justify-between">
            <h2 id="dims-heading" className="font-semibold">
              {t("dimensions")}
            </h2>
            <div
              role="group"
              aria-label={t("units")}
              className="flex rounded-md border border-border text-xs"
            >
              {(["cm", "in"] as const).map((u) => (
                <button
                  key={u}
                  type="button"
                  aria-pressed={unit === u}
                  onClick={() => setUnit(u)}
                  className={`px-2 py-1 ${unit === u ? "bg-primary text-primary-foreground" : ""}`}
                >
                  {u}
                </button>
              ))}
            </div>
          </div>
          <table className="w-full text-sm" data-testid="dimensions-table">
            <tbody className="divide-y divide-border">
              {rows
                .filter(([, mm]) => mm !== null)
                .map(([label, mm]) => (
                  <tr key={label}>
                    <th scope="row" className="py-1.5 text-start font-normal text-muted-foreground">
                      {label}
                    </th>
                    <td className="py-1.5 text-end font-medium" dir="ltr">
                      {formatLength(mm!, unit)}
                    </td>
                  </tr>
                ))}
              {variant.weightG ? (
                <tr>
                  <th scope="row" className="py-1.5 text-start font-normal text-muted-foreground">
                    {t("weight")}
                  </th>
                  <td className="py-1.5 text-end font-medium" dir="ltr">
                    {(variant.weightG / 1000).toFixed(1)} kg
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </section>

        {description ? (
          <section aria-labelledby="desc-heading" className="grid gap-2">
            <h2 id="desc-heading" className="font-semibold">
              {t("description")}
            </h2>
            <p className="whitespace-pre-line text-sm leading-relaxed">{description}</p>
          </section>
        ) : null}

        {[...product.materials, ...product.colours, ...product.styleTags].length ? (
          <ul className="flex flex-wrap gap-2 text-xs">
            {[...product.styleTags, ...product.materials, ...product.colours].map((tag) => (
              <li key={tag} className="rounded-full bg-muted px-2.5 py-1 capitalize">
                {tag}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}
