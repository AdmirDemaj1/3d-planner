import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { PortalShell } from "@/components/portal-shell";

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const t = await getTranslations("admin");
  return (
    <PortalShell
      title={t("title")}
      nav={[
        { href: "/admin/orders", label: t("navOrders") },
        { href: "/admin/products", label: t("navProducts") },
        { href: "/admin/categories", label: t("navCategories") },
        { href: "/admin/samples", label: t("navSamples") },
        { href: "/admin/vendors", label: t("navVendors") },
      ]}
    >
      {children}
    </PortalShell>
  );
}
