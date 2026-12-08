import { getTranslations, setRequestLocale } from "next-intl/server";
import { VendorQueue } from "@/components/admin/vendor-review";

export async function generateMetadata() {
  const t = await getTranslations("adminVendors");
  return { title: t("title"), robots: { index: false } };
}

export default async function AdminVendorsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <VendorQueue />;
}
