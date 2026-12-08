"use client";

import { create } from "zustand";
import { type Schemas, publicApi } from "@/lib/api";
import type { VariantSize } from "./placement";

export type PlannerVariant = Schemas["PlannerVariantDto"];

interface CatalogState {
  variants: Record<string, PlannerVariant>;
  /** Ids the API did not return (unpublished or deleted products). */
  missing: Record<string, true>;
}

/** Variant details the planner needs (size, placement, model, price), cached per page. */
export const useCatalog = create<CatalogState>(() => ({ variants: {}, missing: {} }));

const inFlight = new Set<string>();

export async function ensureVariants(ids: readonly string[]): Promise<void> {
  const { variants, missing } = useCatalog.getState();
  const wanted = [...new Set(ids)].filter(
    (id) => !variants[id] && !missing[id] && !inFlight.has(id),
  );
  for (let i = 0; i < wanted.length; i += 200) {
    const chunk = wanted.slice(i, i + 200);
    chunk.forEach((id) => inFlight.add(id));
    try {
      const { data } = await publicApi.GET("/v1/products/variants", {
        params: { query: { ids: chunk.join(",") } },
      });
      const found = Object.fromEntries((data ?? []).map((v) => [v.variantId, v]));
      const notFound = Object.fromEntries(
        chunk.filter((id) => !found[id]).map((id) => [id, true as const]),
      );
      useCatalog.setState((s) => ({
        variants: { ...s.variants, ...found },
        missing: { ...s.missing, ...notFound },
      }));
    } finally {
      chunk.forEach((id) => inFlight.delete(id));
    }
  }
}

/** Adds variants already fetched elsewhere (e.g. the product browser) to the cache. */
export function rememberVariants(list: readonly PlannerVariant[]): void {
  useCatalog.setState((s) => ({
    variants: { ...s.variants, ...Object.fromEntries(list.map((v) => [v.variantId, v])) },
  }));
}

export function sizeOf(variants: Record<string, PlannerVariant>) {
  return (variantId: string): VariantSize | undefined => {
    const v = variants[variantId];
    return v
      ? {
          widthMm: v.widthMm,
          depthMm: v.depthMm,
          heightMm: v.heightMm,
          placement: v.placement as VariantSize["placement"],
        }
      : undefined;
  };
}
