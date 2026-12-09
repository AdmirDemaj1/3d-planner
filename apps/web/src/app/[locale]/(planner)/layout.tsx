import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { AccountMenu } from "@/components/auth/account-menu";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { Link } from "@/i18n/navigation";

/** Full-screen planner shell: slim top bar, the canvas gets the rest of the viewport. */
export default async function PlannerLayout({ children }: { children: ReactNode }) {
  const t = await getTranslations("planner");
  return (
    <div className="flex h-dvh flex-col">
      <header className="flex h-12 items-center justify-between border-b border-border px-4">
        <Link href="/" className="text-sm font-medium hover:underline">
          {t("backToStore")}
        </Link>
        <div className="flex items-center gap-1">
          <LocaleSwitcher />
          <AccountMenu />
        </div>
      </header>
      {/* Scrolls when a page is taller than the window (upload, photos, my homes); the editor fits
          exactly, so it never scrolls on desktop. */}
      <main id="main" className="relative min-h-0 flex-1 overflow-y-auto">
        {children}
      </main>
    </div>
  );
}
