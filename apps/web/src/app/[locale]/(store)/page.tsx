import { Button } from "@homecraft/ui";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Link } from "@/i18n/navigation";

export default async function HomePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("home");

  return (
    <section className="mx-auto max-w-6xl px-4 py-16 sm:py-24">
      <h1 className="max-w-3xl text-4xl font-semibold tracking-tight sm:text-5xl">
        {t("heading")}
      </h1>
      <p className="mt-6 max-w-2xl text-lg text-muted-foreground">{t("intro")}</p>
      <div className="mt-10 flex flex-wrap gap-3">
        <Button asChild size="lg">
          <Link href="/planner">{t("startPlanner")}</Link>
        </Button>
        <Button variant="outline" size="lg" disabled title={t("comingSoon")}>
          {t("browse")}
        </Button>
      </div>
      <p className="mt-4 text-sm text-muted-foreground">{t("comingSoon")}</p>
    </section>
  );
}
