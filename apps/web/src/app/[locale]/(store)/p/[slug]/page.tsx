import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { cache } from "react";
import { ProductDetail } from "@/components/store/product-detail";
import { Link } from "@/i18n/navigation";
import { API_URL } from "@/lib/api";
import { SITE_URL, alternates, serverApi } from "@/lib/server-api";

/** One API call per request, shared by generateMetadata and the page. */
const getProduct = cache(async (slug: string) => {
  try {
    const { data } = await serverApi.GET("/v1/products/{slug}", { params: { path: { slug } } });
    return data ?? null;
  } catch {
    return null;
  }
});

type Params = Promise<{ locale: string; slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale, slug } = await params;
  const product = await getProduct(slug);
  if (!product) return {};
  const title = locale === "ar" ? product.titleAr : product.titleEn;
  const description =
    (locale === "ar" ? product.descriptionAr : product.descriptionEn).slice(0, 160) || title;
  const image = product.media[0] ? `${API_URL}${product.media[0].url}` : undefined;
  return {
    title,
    description,
    alternates: alternates(`/p/${slug}`, locale),
    openGraph: {
      type: "website",
      title,
      description,
      url: `${SITE_URL}/${locale}/p/${slug}`,
      locale: locale === "ar" ? "ar_AE" : "en_AE",
      ...(image ? { images: [{ url: image }] } : {}),
    },
  };
}

export default async function ProductPage({ params }: { params: Params }) {
  const { locale, slug } = await params;
  setRequestLocale(locale);
  const product = await getProduct(slug);
  if (!product) notFound();
  const t = await getTranslations("store");
  const title = locale === "ar" ? product.titleAr : product.titleEn;
  const prices = product.variants.map((v) => v.priceMinor);

  // schema.org Product for rich results.
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: title,
    description: locale === "ar" ? product.descriptionAr : product.descriptionEn,
    sku: product.variants[0]?.sku,
    ...(product.brand ? { brand: { "@type": "Brand", name: product.brand } } : {}),
    ...(product.media.length ? { image: product.media.map((m) => `${API_URL}${m.url}`) } : {}),
    offers: {
      "@type": "AggregateOffer",
      priceCurrency: product.variants[0]?.currency ?? "AED",
      lowPrice: (Math.min(...prices) / 100).toFixed(2),
      highPrice: (Math.max(...prices) / 100).toFixed(2),
      offerCount: product.variants.length,
      availability: product.variants.some((v) => v.stock > 0)
        ? "https://schema.org/InStock"
        : "https://schema.org/OutOfStock",
    },
  };

  return (
    <section className="mx-auto grid max-w-6xl gap-6 px-4 py-8">
      <nav aria-label={t("breadcrumb")} className="text-sm text-muted-foreground">
        <Link href="/" className="hover:underline">
          {t("home")}
        </Link>
        <span aria-hidden className="mx-2">
          /
        </span>
        <Link href={`/c/${product.category.slug}`} className="hover:underline">
          {locale === "ar" ? product.category.nameAr : product.category.nameEn}
        </Link>
      </nav>
      <ProductDetail product={product} />
      <script
        type="application/ld+json"
        // JSON.stringify output with "<" escaped cannot break out of the script element.
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }}
      />
    </section>
  );
}
