import { getTranslations, setRequestLocale } from "next-intl/server";
import { DesignEditorPage } from "@/components/planner/planner-pages";

export async function generateMetadata() {
  const t = await getTranslations("planner");
  return { title: t("title"), robots: { index: false } };
}

export default async function DesignPage({
  params,
}: {
  params: Promise<{ locale: string; designId: string }>;
}) {
  const { locale, designId } = await params;
  setRequestLocale(locale);
  return <DesignEditorPage id={designId} />;
}
