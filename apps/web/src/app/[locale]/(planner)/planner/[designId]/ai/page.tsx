import { getTranslations, setRequestLocale } from "next-intl/server";
import { PlanAiPage } from "@/components/planner/plan-ai";

export async function generateMetadata() {
  const t = await getTranslations("planner.ai");
  return { title: t("title"), robots: { index: false } };
}

export default async function AiPage({
  params,
}: {
  params: Promise<{ locale: string; designId: string }>;
}) {
  const { locale, designId } = await params;
  setRequestLocale(locale);
  return <PlanAiPage designId={designId} />;
}
