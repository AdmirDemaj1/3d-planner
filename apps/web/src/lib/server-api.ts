import { createApiClient } from "@homecraft/api-client";
import { routing } from "@/i18n/routing";
import { API_URL, type Schemas } from "./api";

/**
 * API client for server components. Inside docker compose the web server reaches the API over the
 * internal network (INTERNAL_API_URL); responses are cached for 60 s like the API's Cache-Control.
 */
const INTERNAL_API_URL = process.env["INTERNAL_API_URL"] ?? API_URL;

export const serverApi = createApiClient(INTERNAL_API_URL, {
  fetch: (request: Request) => fetch(request, { next: { revalidate: 60 } } as RequestInit),
});

/** Public site origin for canonical URLs, Open Graph and the sitemap. */
export const SITE_URL = (process.env["NEXT_PUBLIC_SITE_URL"] ?? "http://localhost:3000").replace(
  /\/$/,
  "",
);

export type Category = Schemas["CategoryDto"];

/** Categories from the API, or null when it is unreachable (callers fall back gracefully). */
export async function getCategories(): Promise<Category[] | null> {
  try {
    const { data } = await serverApi.GET("/v1/categories");
    return data ?? null;
  } catch {
    return null;
  }
}

export function localized<T extends { [k: string]: unknown }>(
  obj: T,
  field: "title" | "name" | "description",
  locale: string,
): string {
  const key = `${field}${locale === "ar" ? "Ar" : "En"}`;
  return String(obj[key] ?? "");
}

/** hreflang alternates for a locale-independent path such as "/p/oslo-sofa". */
export function alternates(path: string, locale: string) {
  return {
    canonical: `${SITE_URL}/${locale}${path}`,
    languages: Object.fromEntries(routing.locales.map((l) => [l, `${SITE_URL}/${l}${path}`])),
  };
}
