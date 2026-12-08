import { getTranslations, setRequestLocale } from "next-intl/server";
import { HomesPage } from "@/components/planner/planner-pages";

export async function generateMetadata() {
  const t = await getTranslations("planner");
  return { title: t("myHomes"), robots: { index: false } };
}

export default async function PlannerPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return (
    <div className="h-full overflow-y-auto">
      <HomesPage />
    </div>
  );
}
