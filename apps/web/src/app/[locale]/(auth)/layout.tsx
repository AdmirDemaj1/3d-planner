import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { Link } from "@/i18n/navigation";

/** Centered shell for sign-in, sign-up and password pages. */
export default async function AuthLayout({ children }: { children: ReactNode }) {
  const t = await getTranslations("header");
  return (
    <div className="flex min-h-dvh flex-col bg-muted">
      <header className="flex h-14 items-center justify-between px-4">
        <Link href="/" className="text-lg font-semibold">
          {t("brand")}
        </Link>
        <LocaleSwitcher />
      </header>
      <main id="main" className="flex flex-1 items-start justify-center px-4 py-8 sm:items-center">
        <div className="w-full max-w-md">{children}</div>
      </main>
    </div>
  );
}
