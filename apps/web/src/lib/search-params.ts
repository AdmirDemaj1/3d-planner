import { cmToMm } from "@homecraft/geometry";
import { parseMajorToMinor } from "./format";

/**
 * Storefront URL parameters are human units (cm, AED) so links are readable and shareable:
 *   /en/c/sofas-armchairs?minW=180&maxW=220&maxPrice=3000&colours=grey&sort=price_asc
 * The API takes integer mm and minor units. This file is the only translation between the two.
 */
export const SORTS = ["relevance", "price_asc", "price_desc", "newest"] as const;
export type Sort = (typeof SORTS)[number];

export type UrlParams = Record<string, string | string[] | undefined>;

export interface ApiSearchQuery {
  q?: string;
  category?: string;
  minPriceMinor?: number;
  maxPriceMinor?: number;
  minWidthMm?: number;
  maxWidthMm?: number;
  minDepthMm?: number;
  maxDepthMm?: number;
  minHeightMm?: number;
  maxHeightMm?: number;
  colours?: string[];
  materials?: string[];
  styles?: string[];
  inStock?: boolean;
  has3d?: boolean;
  sort?: Sort;
  page?: number;
  pageSize?: number;
}

function first(value: string | string[] | undefined): string | undefined {
  const v = Array.isArray(value) ? value[0] : value;
  return v === undefined || v.trim() === "" ? undefined : v.trim();
}

function cm(value: string | string[] | undefined): number | undefined {
  const v = first(value);
  if (v === undefined) return undefined;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 10_000 ? cmToMm(n) : undefined;
}

function aed(value: string | string[] | undefined): number | undefined {
  const v = first(value);
  return v === undefined ? undefined : (parseMajorToMinor(v) ?? undefined);
}

function list(value: string | string[] | undefined): string[] | undefined {
  const raw = Array.isArray(value) ? value.join(",") : value;
  const items = (raw ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return items.length ? [...new Set(items)].slice(0, 20) : undefined;
}

/** URL (cm, AED) → API query (mm, fils). Invalid values are dropped, never sent. */
export function toApiQuery(params: UrlParams, category?: string): ApiSearchQuery {
  const sort = first(params["sort"]);
  const rawPage = first(params["page"]);
  const page = rawPage === undefined ? undefined : Number(rawPage);
  const query: ApiSearchQuery = {
    q: first(params["q"])?.slice(0, 200),
    category,
    minPriceMinor: aed(params["minPrice"]),
    maxPriceMinor: aed(params["maxPrice"]),
    minWidthMm: cm(params["minW"]),
    maxWidthMm: cm(params["maxW"]),
    minDepthMm: cm(params["minD"]),
    maxDepthMm: cm(params["maxD"]),
    minHeightMm: cm(params["minH"]),
    maxHeightMm: cm(params["maxH"]),
    colours: list(params["colours"]),
    materials: list(params["materials"]),
    styles: list(params["styles"]),
    inStock: first(params["inStock"]) === "1" ? true : undefined,
    has3d: first(params["has3d"]) === "1" ? true : undefined,
    sort: SORTS.includes(sort as Sort) ? (sort as Sort) : undefined,
    page:
      page !== undefined && Number.isInteger(page) && page >= 1 && page <= 200 ? page : undefined,
    pageSize: 24,
  };
  // Drop undefined keys so the API sees only what the user set.
  return Object.fromEntries(
    Object.entries(query).filter(([, v]) => v !== undefined),
  ) as ApiSearchQuery;
}

/** Comma-joins list values for the API (it accepts "a,b"). */
export function serializeForApi(query: ApiSearchQuery): Record<string, string | number | boolean> {
  return Object.fromEntries(
    Object.entries(query).map(([k, v]) => [
      k,
      Array.isArray(v) ? v.join(",") : (v as string | number | boolean),
    ]),
  );
}

/** Returns a new URL query string with `changes` applied (undefined/empty removes a key; page resets). */
export function withParams(
  current: URLSearchParams,
  changes: Record<string, string | undefined>,
): string {
  const next = new URLSearchParams(current);
  for (const [key, value] of Object.entries(changes)) {
    if (value === undefined || value === "") next.delete(key);
    else next.set(key, value);
  }
  if (!("page" in changes)) next.delete("page");
  const s = next.toString();
  return s ? `?${s}` : "";
}
