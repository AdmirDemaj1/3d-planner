import { Alert } from "@homecraft/ui";
import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import type { Schemas } from "@/lib/api";
import { serverApi } from "@/lib/server-api";
import { type UrlParams, serializeForApi, toApiQuery } from "@/lib/search-params";
import { Filters } from "./filters";
import { ProductGrid } from "./product-card";

type Result = Schemas["SearchResultDto"];

/** Server-rendered product listing with filters, used by category and search pages. */
export async function Listing({
  heading,
  params,
  category,
  basePath,
  locale,
}: {
  heading: string;
  params: UrlParams;
  category?: string;
  basePath: string;
  locale: string;
}) {
  const t = await getTranslations("store");
  const query = toApiQuery(params, category);
  let result: Result | null = null;
  try {
    const { data } = await serverApi.GET("/v1/products", {
      params: { query: serializeForApi(query) as never },
    });
    result = data ?? null;
  } catch {
    result = null;
  }

  const pageHref = (page: number) => {
    const next = new URLSearchParams(
      Object.entries(params).flatMap(([k, v]) =>
        v === undefined ? [] : (Array.isArray(v) ? v : [v]).map((x) => [k, x] as [string, string]),
      ),
    );
    if (page > 1) next.set("page", String(page));
    else next.delete("page");
    const s = next.toString();
    return `${basePath}${s ? `?${s}` : ""}`;
  };

  return (
    <section className="mx-auto grid max-w-6xl gap-6 px-4 py-8">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h1 className="text-3xl font-semibold">{heading}</h1>
        {result ? (
          <p className="text-sm text-muted-foreground" data-testid="result-count">
            {t("resultCount", { count: result.total })}
          </p>
        ) : null}
      </div>
      {!result ? (
        <Alert variant="error">{t("unavailable")}</Alert>
      ) : (
        <div className="grid gap-8 md:grid-cols-[16rem_1fr]">
          <Filters facets={result.facets} />
          <div className="grid content-start gap-6">
            {result.items.length === 0 ? (
              <p className="text-muted-foreground" data-testid="no-results">
                {t("noResults")}
              </p>
            ) : (
              <ProductGrid products={result.items} locale={locale} />
            )}
            {result.totalPages > 1 ? (
              <nav
                aria-label={t("pagination")}
                className="flex flex-wrap items-center justify-center gap-2"
              >
                {Array.from({ length: Math.min(result.totalPages, 20) }, (_, i) => i + 1).map(
                  (p) => (
                    <Link
                      key={p}
                      href={pageHref(p)}
                      aria-current={p === result.page ? "page" : undefined}
                      className={`rounded px-3 py-1 text-sm ${p === result.page ? "bg-primary text-primary-foreground" : "bg-muted hover:bg-secondary"}`}
                    >
                      {p}
                    </Link>
                  ),
                )}
              </nav>
            ) : null}
          </div>
        </div>
      )}
    </section>
  );
}
