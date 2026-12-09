"use client";

import { Alert, Spinner } from "@homecraft/ui";
import type { Scene } from "@homecraft/scene-schema";
import { useTranslations } from "next-intl";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useState } from "react";
import { RequireAuth } from "@/components/auth/require-auth";
import { type Schemas, publicApi } from "@/lib/api";
import { api } from "@/lib/auth/session";

// three.js and Rapier (WebAssembly) run in the browser only.
const TourView = dynamic(() => import("./tour-view"), {
  ssr: false,
  loading: () => <Spinner label="…" className="m-6" />,
});

function DesignTour({ id }: { id: string }) {
  const t = useTranslations("tour");
  const [design, setDesign] = useState<Schemas["DesignDto"] | null>(null);
  const [notFound, setNotFound] = useState(false);
  useEffect(() => {
    api
      .GET("/v1/designs/{id}", { params: { path: { id } } })
      .then(({ data }) => (data ? setDesign(data) : setNotFound(true)))
      .catch(() => setNotFound(true));
  }, [id]);
  const scene = useMemo(() => (design ? (design.scene as unknown as Scene) : null), [design]);
  if (notFound)
    return (
      <Alert variant="error" className="m-6">
        {t("notFound")}
      </Alert>
    );
  if (!design || !scene) return <Spinner label={t("loading")} className="m-6" />;
  return (
    <TourView
      scene={scene}
      title={design.homeName}
      backHref={`/planner/${id}`}
      backLabel={t("backToEditor")}
    />
  );
}

/** The tour of the shopper's own design. */
export function DesignTourPage({ designId }: { designId: string }) {
  return <RequireAuth>{() => <DesignTour id={designId} />}</RequireAuth>;
}

/** The tour of a shared (read-only) design: opens without signing in. */
export function SharedTourPage({ token }: { token: string }) {
  const t = useTranslations("tour");
  const [design, setDesign] = useState<Schemas["SharedDesignDto"] | null>(null);
  const [notFound, setNotFound] = useState(false);
  useEffect(() => {
    publicApi
      .GET("/v1/shared/{token}", { params: { path: { token } } })
      .then(({ data }) => (data ? setDesign(data) : setNotFound(true)))
      .catch(() => setNotFound(true));
  }, [token]);
  const scene = useMemo(() => (design ? (design.scene as unknown as Scene) : null), [design]);
  if (notFound)
    return (
      <Alert variant="error" className="m-6">
        {t("notFound")}
      </Alert>
    );
  if (!design || !scene) return <Spinner label={t("loading")} className="m-6" />;
  return (
    <TourView
      scene={scene}
      title={design.homeName}
      backHref={`/s/${token}`}
      backLabel={t("backToDesign")}
    />
  );
}
