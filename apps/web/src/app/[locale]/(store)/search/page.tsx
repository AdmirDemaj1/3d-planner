import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Listing } from "@/components/store/listing";
import type { UrlParams } from "@/lib/search-params";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("store");
  // Search result pages are not indexed (thin, infinite URL space).
  return { title: t("searchTitle"), robots: { index: false, follow: true } };
}

export default async function SearchPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<UrlParams>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const query = await searchParams;
  const t = await getTranslations("store");
  const q = typeof query["q"] === "string" ? query["q"] : "";
  return (
    <Listing
      heading={q ? t("resultsFor", { q }) : t("searchTitle")}
      params={query}
      basePath="/search"
      locale={locale}
    />
  );
}
