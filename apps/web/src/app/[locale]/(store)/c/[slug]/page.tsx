import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { Listing } from "@/components/store/listing";
import { LAUNCH_CATEGORY_SLUGS } from "@/lib/launch-categories";
import { alternates, getCategories } from "@/lib/server-api";
import type { UrlParams } from "@/lib/search-params";

type Params = Promise<{ locale: string; slug: string }>;

/** Category name from the API (categories are data); falls back to the launch list if the API is down. */
async function resolveCategory(slug: string, locale: string): Promise<string | null> {
  const categories = await getCategories();
  if (categories) {
    const c = categories.find((x) => x.slug === slug);
    return c ? (locale === "ar" ? c.nameAr : c.nameEn) : null;
  }
  if (!(LAUNCH_CATEGORY_SLUGS as readonly string[]).includes(slug)) return null;
  const t = await getTranslations({ locale, namespace: "categories" });
  return t(slug as (typeof LAUNCH_CATEGORY_SLUGS)[number]);
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale, slug } = await params;
  const name = await resolveCategory(slug, locale);
  if (!name) return {};
  const t = await getTranslations({ locale, namespace: "store" });
  return {
    title: name,
    description: t("categoryDescription", { name }),
    alternates: alternates(`/c/${slug}`, locale),
  };
}

export default async function CategoryPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Promise<UrlParams>;
}) {
  const { locale, slug } = await params;
  setRequestLocale(locale);
  const name = await resolveCategory(slug, locale);
  if (!name) notFound();
  return (
    <Listing
      heading={name}
      params={await searchParams}
      category={slug}
      basePath={`/c/${slug}`}
      locale={locale}
    />
  );
}
