import { Button } from "@homecraft/ui";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { SearchBox } from "@/components/store/search-box";
import { ProductGrid } from "@/components/store/product-card";
import { Link } from "@/i18n/navigation";
import type { Schemas } from "@/lib/api";
import { menuCategories } from "@/lib/menu-categories";
import { serverApi } from "@/lib/server-api";

async function newest(): Promise<Schemas["ProductCardDto"][]> {
  try {
    const { data } = await serverApi.GET("/v1/products", {
      params: { query: { sort: "newest", pageSize: 8 } },
    });
    return data?.items ?? [];
  } catch {
    return [];
  }
}

export default async function HomePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("home");
  const [categories, products] = await Promise.all([menuCategories(), newest()]);

  return (
    <>
      <section className="mx-auto max-w-6xl px-4 py-16 sm:py-24">
        <h1 className="max-w-3xl text-4xl font-semibold tracking-tight sm:text-5xl">
          {t("heading")}
        </h1>
        <p className="mt-6 max-w-2xl text-lg text-muted-foreground">{t("intro")}</p>
        <div className="mt-10 flex flex-wrap gap-3">
          <Button asChild size="lg">
            <Link href="/planner">{t("startPlanner")}</Link>
          </Button>
          <Button asChild variant="outline" size="lg">
            <Link href="/search">{t("browse")}</Link>
          </Button>
        </div>
        <div className="mt-8 md:hidden">
          <SearchBox />
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 pb-12" aria-labelledby="cat-heading">
        <h2 id="cat-heading" className="mb-4 text-2xl font-semibold">
          {t("shopByCategory")}
        </h2>
        <ul
          className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4"
          data-testid="home-categories"
        >
          {categories.map((c) => (
            <li key={c.slug}>
              <Link
                href={`/c/${c.slug}`}
                className="block rounded-md bg-muted px-4 py-3 text-sm font-medium hover:bg-secondary"
              >
                {c.name}
              </Link>
            </li>
          ))}
        </ul>
      </section>

      {products.length ? (
        <section className="mx-auto max-w-6xl px-4 pb-16" aria-labelledby="new-heading">
          <h2 id="new-heading" className="mb-4 text-2xl font-semibold">
            {t("newIn")}
          </h2>
          <ProductGrid products={products} locale={locale} />
        </section>
      ) : null}
    </>
  );
}
