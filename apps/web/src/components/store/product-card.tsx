import { formatLength } from "@homecraft/geometry";
import { Box } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { FavouriteButton } from "@/components/favourites/favourites";
import { Link } from "@/i18n/navigation";
import { API_URL, type Schemas } from "@/lib/api";
import { formatPrice } from "@/lib/format";

type Card = Schemas["ProductCardDto"];

export async function ProductCard({ product, locale }: { product: Card; locale: string }) {
  const t = await getTranslations("store");
  const title = locale === "ar" ? product.titleAr : product.titleEn;
  return (
    <li className="group relative grid gap-2" data-testid="product-card">
      <FavouriteButton productId={product.productId} className="absolute end-2 top-2 z-10" />
      <Link href={`/p/${product.slug}`} className="grid gap-2">
        <div className="relative aspect-square overflow-hidden rounded-md bg-muted">
          {product.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- API-hosted image
            <img
              src={`${API_URL}${product.imageUrl}`}
              alt={title}
              loading="lazy"
              className="size-full object-cover transition-transform group-hover:scale-105"
            />
          ) : (
            <div className="grid size-full place-items-center text-muted-foreground">
              <Box aria-hidden className="size-12" />
            </div>
          )}
          {product.has3d ? (
            <span className="absolute start-2 top-2 rounded bg-background/90 px-2 py-0.5 text-xs font-medium">
              {t("badge3d")}
            </span>
          ) : null}
        </div>
        <span className="font-medium group-hover:underline">{title}</span>
      </Link>
      <span className="text-sm text-muted-foreground" dir="ltr" data-testid="card-dimensions">
        {formatLength(product.widthMm, "cm")} × {formatLength(product.depthMm, "cm")} ×{" "}
        {formatLength(product.heightMm, "cm")}
      </span>
      <span className="font-semibold" data-testid="card-price">
        {formatPrice(product.priceMinor, product.currency, locale)}
      </span>
      {!product.inStock ? <span className="text-xs text-red-700">{t("outOfStock")}</span> : null}
    </li>
  );
}

export async function ProductGrid({ products, locale }: { products: Card[]; locale: string }) {
  return (
    <ul
      className="grid grid-cols-2 gap-x-4 gap-y-8 md:grid-cols-3 lg:grid-cols-4"
      data-testid="product-grid"
    >
      {products.map((p) => (
        <ProductCard key={p.productId} product={p} locale={locale} />
      ))}
    </ul>
  );
}
