import { getTranslations, setRequestLocale } from "next-intl/server";
import { ApplyWizard } from "@/components/vendor/apply-wizard";

export async function generateMetadata() {
  const t = await getTranslations("vendorApply");
  return { title: t("title"), robots: { index: false } };
}

export default async function VendorApplyPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <ApplyWizard />;
}
