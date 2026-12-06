import { ShoppingCart, User } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { CategoryMenu } from "./category-menu";
import { LocaleSwitcher } from "./locale-switcher";

export async function SiteHeader() {
  const t = await getTranslations("header");
  return (
    <header className="relative border-b border-border bg-background">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-30 focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-foreground"
      >
        {t("skipToContent")}
      </a>
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-2 px-4">
        <Link href="/" className="me-4 text-lg font-semibold">
          {t("brand")}
        </Link>
        <CategoryMenu />
        <Link href="/planner" className="rounded-md px-3 py-2 text-sm font-medium hover:bg-muted">
          {t("planner")}
        </Link>
        <div className="ms-auto flex items-center gap-1">
          <LocaleSwitcher />
          <span className="rounded-md p-2 text-muted-foreground" title={t("account")}>
            <User aria-hidden className="size-5" />
            <span className="sr-only">{t("account")}</span>
          </span>
          <span className="rounded-md p-2 text-muted-foreground" title={t("cart")}>
            <ShoppingCart aria-hidden className="size-5" />
            <span className="sr-only">{t("cart")}</span>
          </span>
        </div>
      </div>
    </header>
  );
}
