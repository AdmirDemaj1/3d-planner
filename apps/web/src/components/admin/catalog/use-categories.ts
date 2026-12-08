"use client";

import { useLocale } from "next-intl";
import { useEffect, useState } from "react";
import { type Schemas, publicApi } from "@/lib/api";

export type Category = Schemas["CategoryDto"];

/** Categories from the API (data, not code), with the name in the current language. */
export function useCategories() {
  const locale = useLocale();
  const [categories, setCategories] = useState<Category[]>([]);
  useEffect(() => {
    publicApi
      .GET("/v1/categories")
      .then(({ data }) => setCategories(data ?? []))
      .catch(() => setCategories([]));
  }, []);
  const nameOf = (c: Pick<Category, "nameEn" | "nameAr">) =>
    locale === "ar" ? c.nameAr : c.nameEn;
  return { categories, nameOf };
}
