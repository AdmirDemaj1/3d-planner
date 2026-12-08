import { getTranslations, setRequestLocale } from "next-intl/server";
import { Suspense } from "react";
import { AcceptInvitation } from "@/components/vendor/accept-invitation";

export async function generateMetadata() {
  const t = await getTranslations("vendorInvite");
  return { title: t("title"), robots: { index: false } };
}

export default async function AcceptInvitationPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return (
    <Suspense>
      <AcceptInvitation />
    </Suspense>
  );
}
