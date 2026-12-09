import { getTranslations, setRequestLocale } from "next-intl/server";
import { PlanUploadPage } from "@/components/planner/plan-upload";

export async function generateMetadata() {
  const t = await getTranslations("planner.upload");
  return { title: t("title"), robots: { index: false } };
}

export default async function UploadPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <PlanUploadPage />;
}
