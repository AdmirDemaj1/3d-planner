import { getTranslations, setRequestLocale } from "next-intl/server";

export async function generateMetadata() {
  const t = await getTranslations("planner");
  return { title: t("title"), robots: { index: false } };
}

export default async function PlannerPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("planner");
  return (
    <div className="grid h-full place-items-center bg-muted p-6 text-center">
      <div>
        <h1 className="text-2xl font-semibold">{t("title")}</h1>
        <p className="mt-2 text-muted-foreground">{t("placeholder")}</p>
      </div>
    </div>
  );
}
