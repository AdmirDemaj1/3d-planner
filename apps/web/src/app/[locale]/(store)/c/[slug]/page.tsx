import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { LAUNCH_CATEGORY_SLUGS, type LaunchCategorySlug } from "@/lib/launch-categories";

function isLaunchCategory(slug: string): slug is LaunchCategorySlug {
  return (LAUNCH_CATEGORY_SLUGS as readonly string[]).includes(slug);
}

/** Placeholder category page; listing, filters and sort arrive in Sprint 4. */
export default async function CategoryPage({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}) {
  const { locale, slug } = await params;
  setRequestLocale(locale);
  if (!isLaunchCategory(slug)) notFound();
  const t = await getTranslations();
  return (
    <section className="mx-auto max-w-6xl px-4 py-12">
      <h1 className="text-3xl font-semibold">{t(`categories.${slug}`)}</h1>
      <p className="mt-2 text-muted-foreground">{t("home.comingSoon")}</p>
    </section>
  );
}
