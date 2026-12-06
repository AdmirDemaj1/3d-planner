"use client";

import { useLocale, useTranslations } from "next-intl";
import { Link, usePathname } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";

/** Switches between English and Arabic, staying on the same page. */
export function LocaleSwitcher() {
  const t = useTranslations("header");
  const locale = useLocale();
  const pathname = usePathname();
  const other = routing.locales.find((l) => l !== locale) ?? routing.defaultLocale;

  return (
    <Link
      href={pathname}
      locale={other}
      hrefLang={other}
      aria-label={t("language")}
      className="rounded-md px-2 py-1 text-sm font-medium hover:bg-muted"
      data-testid="locale-switcher"
    >
      {t("switchTo")}
    </Link>
  );
}
