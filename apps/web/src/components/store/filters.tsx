"use client";

import { Button, Input, Label, Select } from "@homecraft/ui";
import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { type FormEvent, useTransition } from "react";
import { usePathname, useRouter } from "@/i18n/navigation";
import type { Schemas } from "@/lib/api";
import { SORTS, withParams } from "@/lib/search-params";

type Facets = Schemas["SearchFacetsDto"];

/** Filter + sort controls. State lives in the URL so results are shareable and server-rendered. */
export function Filters({ facets }: { facets: Facets }) {
  const t = useTranslations("store");
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();

  const apply = (changes: Record<string, string | undefined>) =>
    startTransition(() =>
      router.push(`${pathname}${withParams(params, changes)}`, { scroll: false }),
    );

  function submitRanges(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const changes: Record<string, string | undefined> = {};
    for (const key of ["minPrice", "maxPrice", "minW", "maxW", "minD", "maxD", "minH", "maxH"]) {
      changes[key] = String(f.get(key) ?? "").trim() || undefined;
    }
    apply(changes);
  }

  const selected = (key: string) => new Set((params.get(key) ?? "").split(",").filter(Boolean));
  const toggle = (key: string, value: string) => {
    const set = selected(key);
    if (set.has(value)) set.delete(value);
    else set.add(value);
    apply({ [key]: [...set].join(",") || undefined });
  };

  const range = (minKey: string, maxKey: string, label: string, unit: string) => (
    <fieldset className="grid gap-1.5">
      <legend className="text-sm font-medium">
        {label} ({unit})
      </legend>
      <div className="flex items-center gap-2">
        <Input
          name={minKey}
          aria-label={`${label} ${t("min")}`}
          inputMode="decimal"
          placeholder={t("min")}
          defaultValue={params.get(minKey) ?? ""}
          className="h-9"
        />
        <span aria-hidden>–</span>
        <Input
          name={maxKey}
          aria-label={`${label} ${t("max")}`}
          inputMode="decimal"
          placeholder={t("max")}
          defaultValue={params.get(maxKey) ?? ""}
          className="h-9"
        />
      </div>
    </fieldset>
  );

  const facetGroup = (key: string, label: string, values: { value: string; count: number }[]) =>
    values.length ? (
      <fieldset className="grid gap-1.5">
        <legend className="text-sm font-medium">{label}</legend>
        {values.slice(0, 12).map((v) => (
          <label key={v.value} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={selected(key).has(v.value)}
              onChange={() => toggle(key, v.value)}
              className="size-4 accent-[var(--primary)]"
            />
            <span className="capitalize">{v.value}</span>
            <span className="text-muted-foreground">({v.count})</span>
          </label>
        ))}
      </fieldset>
    ) : null;

  return (
    <aside
      className="grid content-start gap-6"
      aria-label={t("filters")}
      aria-busy={pending}
      data-testid="filters"
    >
      <div className="grid gap-1.5">
        <Label htmlFor="sort">{t("sortLabel")}</Label>
        <Select
          id="sort"
          value={params.get("sort") ?? "relevance"}
          onChange={(e) =>
            apply({ sort: e.target.value === "relevance" ? undefined : e.target.value })
          }
        >
          {SORTS.map((s) => (
            <option key={s} value={s}>
              {t(`sort.${s}`)}
            </option>
          ))}
        </Select>
      </div>

      <form onSubmit={submitRanges} className="grid gap-4">
        {range("minPrice", "maxPrice", t("price"), "AED")}
        {range("minW", "maxW", t("width"), "cm")}
        {range("minD", "maxD", t("depth"), "cm")}
        {range("minH", "maxH", t("height"), "cm")}
        <Button type="submit" variant="outline" size="sm">
          {t("applyFilters")}
        </Button>
      </form>

      <fieldset className="grid gap-1.5">
        <legend className="text-sm font-medium">{t("availability")}</legend>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={params.get("inStock") === "1"}
            onChange={(e) => apply({ inStock: e.target.checked ? "1" : undefined })}
            className="size-4"
          />
          {t("inStockOnly")}
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={params.get("has3d") === "1"}
            onChange={(e) => apply({ has3d: e.target.checked ? "1" : undefined })}
            className="size-4"
          />
          {t("with3dOnly")}
        </label>
      </fieldset>

      {facetGroup("colours", t("colours"), facets.colours)}
      {facetGroup("materials", t("materials"), facets.materials)}
      {facetGroup("styles", t("styles"), facets.styles)}

      {params.toString() ? (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => startTransition(() => router.push(pathname))}
        >
          {t("clearFilters")}
        </Button>
      ) : null}
    </aside>
  );
}
