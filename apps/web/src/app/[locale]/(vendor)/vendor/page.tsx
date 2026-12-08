import { getTranslations, setRequestLocale } from "next-intl/server";
import { VendorDashboard } from "@/components/vendor/vendor-dashboard";

export async function generateMetadata() {
  const t = await getTranslations("vendor");
  return { title: t("title"), robots: { index: false } };
}

export default async function VendorPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <VendorDashboard />;
}
