import { getTranslations, setRequestLocale } from "next-intl/server";
import { DesignTourPage } from "@/components/tour/tour-pages";

export async function generateMetadata() {
  const t = await getTranslations("tour");
  return { title: t("title"), robots: { index: false } };
}

export default async function TourPage({
  params,
}: {
  params: Promise<{ locale: string; designId: string }>;
}) {
  const { locale, designId } = await params;
  setRequestLocale(locale);
  return <DesignTourPage designId={designId} />;
}
