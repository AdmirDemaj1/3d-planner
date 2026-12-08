import { getTranslations, setRequestLocale } from "next-intl/server";
import { VendorDetail } from "@/components/admin/vendor-review";

export async function generateMetadata() {
  const t = await getTranslations("adminVendors");
  return { title: t("details"), robots: { index: false } };
}

export default async function AdminVendorPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  return <VendorDetail id={id} />;
}
