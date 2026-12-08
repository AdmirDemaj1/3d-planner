import type { MetadataRoute } from "next";
import { routing } from "@/i18n/routing";
import { SITE_URL, getCategories, serverApi } from "@/lib/server-api";

/**
 * Home, categories and published products in every language. Rendered per request (API data is
 * cached 60 s): a build-time render would run where the API is unreachable and cache an empty map.
 */
export const dynamic = "force-dynamic";

function entry(path: string, lastModified?: string, priority = 0.5): MetadataRoute.Sitemap[number] {
  return {
    url: `${SITE_URL}/${routing.defaultLocale}${path}`,
    ...(lastModified ? { lastModified } : {}),
    priority,
    alternates: {
      languages: Object.fromEntries(routing.locales.map((l) => [l, `${SITE_URL}/${l}${path}`])),
    },
  };
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [categories, products] = await Promise.all([
    getCategories(),
    serverApi
      .GET("/v1/products/sitemap")
      .then(({ data }) => data ?? [])
      .catch(() => []),
  ]);
  return [
    entry("", undefined, 1),
    ...(categories ?? []).map((c) => entry(`/c/${c.slug}`, undefined, 0.7)),
    ...products.map((p) => entry(`/p/${p.slug}`, p.updatedAt, 0.8)),
  ];
}
