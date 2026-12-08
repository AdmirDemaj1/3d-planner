import { getTranslations, setRequestLocale } from "next-intl/server";
import { AdminSamplesPage } from "@/components/planner/planner-pages";

export async function generateMetadata() {
  const t = await getTranslations("planner");
  return { title: t("samplesTitle"), robots: { index: false } };
}

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <AdminSamplesPage />;
}
