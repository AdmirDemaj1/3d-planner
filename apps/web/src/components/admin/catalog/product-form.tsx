"use client";

import { Alert, Button, Field, Input, Select, Textarea } from "@homecraft/ui";
import { useTranslations } from "next-intl";
import { type FormEvent, useState } from "react";
import type { ApiFailure, Schemas } from "@/lib/api";
import { hasFieldError } from "@/lib/api";
import { useErrorMessage } from "@/lib/auth/use-error-message";
import { parseList } from "@/lib/format";
import { useCategories } from "./use-categories";

type Product = Schemas["ProductDto"];
export type ProductFormValues = Schemas["CreateProductDto"];

const PLACEMENTS = ["floor", "wall", "ceiling", "on_surface", "outdoor"] as const;

/** Shared create/edit form for product-level fields. */
export function ProductForm({
  initial,
  submitLabel,
  onSubmit,
}: {
  initial?: Product;
  submitLabel: string;
  onSubmit: (values: ProductFormValues) => Promise<ApiFailure | null>;
}) {
  const t = useTranslations("adminCatalog");
  const errorMessage = useErrorMessage();
  const { categories, nameOf } = useCategories();
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const placement = String(f.get("placement"));
    setPending(true);
    setSaved(false);
    const result = await onSubmit({
      categoryId: String(f.get("categoryId")),
      titleEn: String(f.get("titleEn")),
      titleAr: String(f.get("titleAr")),
      descriptionEn: String(f.get("descriptionEn")),
      descriptionAr: String(f.get("descriptionAr")),
      brand: String(f.get("brand")),
      placement: placement === "" ? null : (placement as (typeof PLACEMENTS)[number]),
      styleTags: parseList(String(f.get("styleTags"))),
      colours: parseList(String(f.get("colours"))),
      materials: parseList(String(f.get("materials"))),
    });
    setPending(false);
    setFailure(result);
    setSaved(result === null);
  }

  const err = (field: string) => (hasFieldError(failure, field) ? t("invalidField") : undefined);

  return (
    <form onSubmit={submit} className="grid gap-4" data-testid="product-form">
      <Field id="categoryId" label={t("category")} error={err("categoryId")}>
        <Select
          id="categoryId"
          name="categoryId"
          required
          defaultValue={initial?.category.id ?? ""}
          key={categories.length}
        >
          <option value="" disabled>
            {t("chooseCategory")}
          </option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {nameOf(c)}
            </option>
          ))}
        </Select>
      </Field>
      <div className="grid gap-4 md:grid-cols-2">
        <Field id="titleEn" label={t("titleEn")} error={err("titleEn")}>
          <Input
            id="titleEn"
            name="titleEn"
            dir="ltr"
            required
            minLength={2}
            maxLength={200}
            defaultValue={initial?.titleEn}
          />
        </Field>
        <Field id="titleAr" label={t("titleAr")} error={err("titleAr")}>
          <Input
            id="titleAr"
            name="titleAr"
            dir="rtl"
            required
            minLength={2}
            maxLength={200}
            defaultValue={initial?.titleAr}
          />
        </Field>
        <Field id="descriptionEn" label={t("descriptionEn")}>
          <Textarea
            id="descriptionEn"
            name="descriptionEn"
            dir="ltr"
            maxLength={5000}
            defaultValue={initial?.descriptionEn}
          />
        </Field>
        <Field id="descriptionAr" label={t("descriptionAr")}>
          <Textarea
            id="descriptionAr"
            name="descriptionAr"
            dir="rtl"
            maxLength={5000}
            defaultValue={initial?.descriptionAr}
          />
        </Field>
        <Field id="brand" label={t("brand")} hint={t("optional")}>
          <Input id="brand" name="brand" maxLength={80} defaultValue={initial?.brand ?? ""} />
        </Field>
        <Field id="placement" label={t("placement")} hint={t("placementHint")}>
          <Select id="placement" name="placement" defaultValue={initial?.placement ?? ""}>
            <option value="">{t("placementDefault")}</option>
            {PLACEMENTS.map((p) => (
              <option key={p} value={p}>
                {t(`placements.${p}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="styleTags" label={t("styleTags")} hint={t("commaHint")}>
          <Input id="styleTags" name="styleTags" defaultValue={initial?.styleTags.join(", ")} />
        </Field>
        <Field id="colours" label={t("colours")} hint={t("commaHint")}>
          <Input id="colours" name="colours" defaultValue={initial?.colours.join(", ")} />
        </Field>
        <Field id="materials" label={t("materials")} hint={t("commaHint")}>
          <Input id="materials" name="materials" defaultValue={initial?.materials.join(", ")} />
        </Field>
      </div>
      {failure ? <Alert variant="error">{errorMessage(failure)}</Alert> : null}
      {saved && initial ? <Alert variant="success">{t("saved")}</Alert> : null}
      <Button type="submit" disabled={pending} className="justify-self-start">
        {submitLabel}
      </Button>
    </form>
  );
}
