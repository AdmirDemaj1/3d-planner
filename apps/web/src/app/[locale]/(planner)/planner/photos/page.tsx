import { getTranslations, setRequestLocale } from "next-intl/server";
import { PlanPhotosPage } from "@/components/planner/plan-photos";

export async function generateMetadata() {
  const t = await getTranslations("planner.photos");
  return { title: t("title"), robots: { index: false } };
}

export default async function PhotosPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <PlanPhotosPage />;
}
