import { defineRouting } from "next-intl/routing";

export const locales = ["en", "ar"] as const;
export type Locale = (typeof locales)[number];

export const routing = defineRouting({
  locales,
  defaultLocale: "en",
  // Every URL carries its locale (/en/..., /ar/...) so pages are indexable per language.
  localePrefix: "always",
});

const rtlLocales: ReadonlySet<Locale> = new Set(["ar"]);

export function directionOf(locale: Locale): "rtl" | "ltr" {
  return rtlLocales.has(locale) ? "rtl" : "ltr";
}
