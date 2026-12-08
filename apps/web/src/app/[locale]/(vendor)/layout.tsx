import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { PortalShell } from "@/components/portal-shell";

export default async function VendorLayout({ children }: { children: ReactNode }) {
  const t = await getTranslations("vendor");
  return (
    <PortalShell title={t("title")} nav={[{ href: "/vendor", label: t("navDashboard") }]}>
      {children}
    </PortalShell>
  );
}
