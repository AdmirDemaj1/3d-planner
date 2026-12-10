"use client";

import { Alert, Badge, Button, Card, CardContent, Field, Input, Spinner } from "@homecraft/ui";
import { formatAreaM2 } from "@homecraft/geometry";
import type { Scene } from "@homecraft/scene-schema";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RequireAuth } from "@/components/auth/require-auth";
import { Link, useRouter } from "@/i18n/navigation";
import { type ApiFailure, type Schemas, publicApi, toFailure } from "@/lib/api";
import { api } from "@/lib/auth/session";
import { useErrorMessage } from "@/lib/auth/use-error-message";
import { PlanEditor, type SaveOutcome } from "./plan-editor";
import { PlanPreview } from "./plan-preview";

type Home = Schemas["HomeDto"];
type Sample = Schemas["SampleSummaryDto"];

const TYPE_ORDER = [
  "studio",
  "one_bedroom",
  "two_bedroom",
  "three_bedroom",
  "villa",
  "office",
  "room",
] as const;

function SampleGallery({
  selected,
  onSelect,
}: {
  selected: string | null;
  onSelect: (slug: string | null) => void;
}) {
  const t = useTranslations("planner");
  const locale = useLocale();
  const [samples, setSamples] = useState<Sample[] | null>(null);
  useEffect(() => {
    publicApi
      .GET("/v1/samples")
      .then(({ data }) => setSamples(data ?? []))
      .catch(() => setSamples([]));
  }, []);
  if (!samples) return <Spinner label={t("loading")} />;
  const grouped = TYPE_ORDER.map((type) => ({
    type,
    items: samples.filter((s) => s.type === type),
  })).filter((g) => g.items.length);
  const option = (slug: string | null, label: string, sub: string, preview: React.ReactNode) => (
    <button
      type="button"
      key={slug ?? "blank"}
      onClick={() => onSelect(slug)}
      aria-pressed={selected === slug}
      className={`grid gap-1 rounded-md border p-2 text-start text-sm ${selected === slug ? "border-primary ring-2 ring-primary/30" : "border-border hover:bg-muted"}`}
      data-testid="sample-option"
      data-slug={slug ?? "blank"}
    >
      {preview}
      <span className="font-medium">{label}</span>
      <span className="text-xs text-muted-foreground">{sub}</span>
    </button>
  );
  return (
    <div className="grid gap-6">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {option(
          null,
          t("blankPlan"),
          t("blankPlanHint"),
          <div className="grid aspect-[4/3] place-items-center rounded bg-muted text-2xl">+</div>,
        )}
      </div>
      {grouped.map((g) => (
        <section key={g.type} className="grid gap-2">
          <h3 className="font-medium">{t(`sampleTypes.${g.type}`)}</h3>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {g.items.map((s) =>
              option(
                s.slug,
                locale === "ar" ? s.nameAr : s.nameEn,
                `${formatAreaM2(s.areaMm2)} · ${t("roomCount", { count: s.roomCount })}`,
                <PlanPreview
                  scene={s.scene}
                  className="aspect-[4/3] w-full rounded bg-background"
                  label={s.nameEn}
                />,
              ),
            )}
          </div>
        </section>
      ))}
    </div>
  );
}

function NewHome({ onCancel }: { onCancel: () => void }) {
  const t = useTranslations("planner");
  const router = useRouter();
  const errorMessage = useErrorMessage();
  const [sample, setSample] = useState<string | null>(null);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [pending, setPending] = useState(false);

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get("name")).trim();
    setPending(true);
    const { data, error, response } = await api.POST("/v1/homes", {
      body: { name, ...(sample ? { sampleSlug: sample } : {}) },
    });
    setPending(false);
    if (data) router.push(`/planner/${data.designs[0]!.id}`);
    else setFailure(toFailure(error, response));
  }

  return (
    <form onSubmit={create} className="grid gap-6" data-testid="new-home-form">
      <Field id="home-name" label={t("homeName")}>
        <Input
          id="home-name"
          name="name"
          required
          maxLength={100}
          defaultValue={t("defaultHomeName")}
          className="max-w-sm"
        />
      </Field>
      <div className="grid gap-2">
        <h2 className="text-lg font-semibold">{t("startFrom")}</h2>
        <Link
          href="/planner/upload"
          className="flex max-w-sm items-center gap-3 rounded-lg border border-dashed border-border p-4 hover:border-primary"
          data-testid="upload-plan-link"
        >
          <span className="grid">
            <span className="font-medium">{t("upload.title")}</span>
            <span className="text-sm text-muted-foreground">{t("upload.entryHint")}</span>
          </span>
        </Link>
        <Link
          href="/planner/photos"
          className="flex max-w-sm items-center gap-3 rounded-lg border border-dashed border-border p-4 hover:border-primary"
          data-testid="room-photos-link"
        >
          <span className="grid">
            <span className="font-medium">{t("photos.title")}</span>
            <span className="text-sm text-muted-foreground">{t("photos.entryHint")}</span>
          </span>
        </Link>
        <SampleGallery selected={sample} onSelect={setSample} />
      </div>
      {failure ? <Alert variant="error">{errorMessage(failure)}</Alert> : null}
      <div className="flex gap-2">
        <Button type="submit" disabled={pending} data-testid="create-home">
          {t("createHome")}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}

function Homes() {
  const t = useTranslations("planner");
  const format = useFormatter();
  const [homes, setHomes] = useState<Home[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [scenes, setScenes] = useState<Record<string, unknown>>({});

  const load = useCallback(async () => {
    const { data } = await api.GET("/v1/homes");
    setHomes(data ?? []);
    if (data?.length === 0) setCreating(true);
    // Previews: fetch each home's main design scene.
    for (const h of data ?? []) {
      const designId = h.designs[0]?.id;
      if (!designId) continue;
      void api
        .GET("/v1/designs/{id}", { params: { path: { id: designId } } })
        .then(({ data: d }) => {
          if (d) setScenes((s) => ({ ...s, [designId]: d.scene }));
        });
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function remove(id: string) {
    if (!window.confirm(t("confirmDeleteHome"))) return;
    await api.DELETE("/v1/homes/{id}", { params: { path: { id } } });
    await load();
  }

  if (!homes) return <Spinner label={t("loading")} className="m-6" />;
  return (
    <div className="mx-auto grid max-w-6xl gap-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">{creating ? t("newHome") : t("myHomes")}</h1>
        {!creating ? (
          <Button onClick={() => setCreating(true)} data-testid="new-home">
            {t("newHome")}
          </Button>
        ) : null}
      </div>
      {creating ? (
        <NewHome onCancel={() => setCreating(false)} />
      ) : (
        <ul
          className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
          data-testid="home-list"
        >
          {homes.map((h) => {
            const design = h.designs[0];
            return (
              <li key={h.id}>
                <Card>
                  <CardContent className="grid gap-2 pt-4">
                    <Link
                      href={design ? `/planner/${design.id}` : "/planner"}
                      className="grid gap-2"
                    >
                      <PlanPreview
                        scene={design ? scenes[design.id] : null}
                        className="aspect-[4/3] w-full rounded bg-muted"
                        label={h.name}
                      />
                      <span className="font-medium hover:underline">{h.name}</span>
                    </Link>
                    <span className="text-xs text-muted-foreground">
                      {design
                        ? `${formatAreaM2(design.areaMm2)} · ${t("roomCount", { count: design.roomCount })} · `
                        : ""}
                      {t("edited", {
                        date: format.dateTime(new Date(h.updatedAt), { dateStyle: "medium" }),
                      })}
                    </span>
                    <div className="flex gap-2">
                      {h.source === "sample" ? <Badge>{t("fromSample")}</Badge> : null}
                      <Button
                        variant="ghost"
                        size="sm"
                        className="ms-auto"
                        onClick={() => void remove(h.id)}
                      >
                        {t("delete")}
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function HomesPage() {
  return <RequireAuth>{() => <Homes />}</RequireAuth>;
}

function DesignEditor({ id }: { id: string }) {
  const t = useTranslations("planner");
  const [design, setDesign] = useState<Schemas["DesignDto"] | null>(null);
  const [notFound, setNotFound] = useState(false);
  const revision = useRef(0);

  useEffect(() => {
    api
      .GET("/v1/designs/{id}", { params: { path: { id } } })
      .then(({ data }) => {
        if (!data) return setNotFound(true);
        revision.current = data.revision;
        setDesign(data);
      })
      .catch(() => setNotFound(true));
  }, [id]);

  const save = useCallback(
    async (scene: Scene): Promise<SaveOutcome> => {
      const { data, response } = await api.PUT("/v1/designs/{id}/scene", {
        params: { path: { id } },
        body: {
          scene: scene as unknown as Record<string, unknown>,
          baseRevision: revision.current,
        },
      });
      if (data) {
        revision.current = data.revision;
        return { ok: true };
      }
      return { ok: false, conflict: response.status === 409 };
    },
    [id],
  );
  /** Restores a snapshot, then reloads the design so the editor shows it. */
  const restoreVersion = useCallback(
    async (versionId: string): Promise<boolean> => {
      const { data } = await api.POST("/v1/designs/{id}/versions/{versionId}/restore", {
        params: { path: { id, versionId } },
        body: { baseRevision: revision.current },
      });
      if (!data) return false;
      const fresh = await api.GET("/v1/designs/{id}", { params: { path: { id } } });
      if (!fresh.data) return false;
      revision.current = fresh.data.revision;
      setDesign(fresh.data);
      return true;
    },
    [id],
  );
  const initialScene = useMemo(
    () => (design ? (design.scene as unknown as Scene) : null),
    [design],
  );

  if (notFound)
    return (
      <Alert variant="error" className="m-6">
        {t("notFound")}
      </Alert>
    );
  if (!design || !initialScene) return <Spinner label={t("loading")} className="m-6" />;
  return (
    <PlanEditor
      initialScene={initialScene}
      title={design.homeName}
      backHref="/planner"
      save={save}
      designId={id}
      tourHref={`/planner/${id}/tour`}
      restoreVersion={restoreVersion}
    />
  );
}

export function DesignEditorPage({ id }: { id: string }) {
  return <RequireAuth>{() => <DesignEditor id={id} />}</RequireAuth>;
}

// ---------------------------------------------------------------------------
// Admin: sample plan library
// ---------------------------------------------------------------------------

function AdminSamples() {
  const t = useTranslations("planner");
  const errorMessage = useErrorMessage();
  const locale = useLocale();
  const [samples, setSamples] = useState<Sample[] | null>(null);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const load = useCallback(async () => {
    const { data } = await api.GET("/v1/admin/samples");
    setSamples(data ?? []);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const { error, response } = await api.POST("/v1/admin/samples", {
      body: {
        slug: String(f.get("slug")),
        nameEn: String(f.get("nameEn")),
        nameAr: String(f.get("nameAr")),
        type: String(f.get("type")) as Sample["type"],
      },
    });
    if (response.ok) {
      form.reset();
      setFailure(null);
      await load();
    } else setFailure(toFailure(error, response));
  }

  async function togglePublished(s: Sample) {
    await api.PATCH("/v1/admin/samples/{id}", {
      params: { path: { id: s.id } },
      body: { published: !s.published },
    });
    await load();
  }

  if (!samples) return <Spinner label={t("loading")} />;
  return (
    <div className="grid gap-6">
      <h1 className="text-2xl font-semibold">{t("samplesTitle")}</h1>
      <ul
        className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
        data-testid="admin-samples"
      >
        {samples.map((s) => (
          <li key={s.id}>
            <Card>
              <CardContent className="grid gap-2 pt-4">
                <PlanPreview
                  scene={s.scene}
                  className="aspect-[4/3] w-full rounded bg-muted"
                  label={s.nameEn}
                />
                <span className="font-medium">{locale === "ar" ? s.nameAr : s.nameEn}</span>
                <span className="text-xs text-muted-foreground">
                  {t(`sampleTypes.${s.type}`)} · {formatAreaM2(s.areaMm2)}
                </span>
                <div className="flex flex-wrap gap-2">
                  <Button asChild size="sm" variant="outline">
                    <Link href={`/admin/samples/${s.slug}`}>{t("editPlan")}</Link>
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => void togglePublished(s)}>
                    {s.published ? t("unpublish") : t("publish")}
                  </Button>
                  {!s.published ? <Badge tone="warning">{t("draft")}</Badge> : null}
                </div>
              </CardContent>
            </Card>
          </li>
        ))}
      </ul>
      <Card>
        <CardContent className="pt-6">
          <form onSubmit={create} className="grid items-end gap-3 md:grid-cols-5">
            <Field id="s-slug" label={t("slug")}>
              <Input id="s-slug" name="slug" required pattern="[a-z0-9]+(-[a-z0-9]+)*" dir="ltr" />
            </Field>
            <Field id="s-en" label={t("nameEn")}>
              <Input id="s-en" name="nameEn" required minLength={2} dir="ltr" />
            </Field>
            <Field id="s-ar" label={t("nameAr")}>
              <Input id="s-ar" name="nameAr" required minLength={2} dir="rtl" />
            </Field>
            <Field id="s-type" label={t("planType")}>
              <select
                id="s-type"
                name="type"
                className="h-10 rounded-md border border-border px-2 text-sm"
              >
                {TYPE_ORDER.map((ty) => (
                  <option key={ty} value={ty}>
                    {t(`sampleTypes.${ty}`)}
                  </option>
                ))}
              </select>
            </Field>
            <Button type="submit">{t("addSample")}</Button>
          </form>
          {failure ? (
            <Alert variant="error" className="mt-3">
              {errorMessage(failure)}
            </Alert>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}

export function AdminSamplesPage() {
  return <RequireAuth roles={["admin"]}>{() => <AdminSamples />}</RequireAuth>;
}

function AdminSampleEditor({ slug }: { slug: string }) {
  const t = useTranslations("planner");
  const locale = useLocale();
  const [sample, setSample] = useState<Sample | null>(null);
  const [notFound, setNotFound] = useState(false);
  useEffect(() => {
    api
      .GET("/v1/admin/samples/{slug}", { params: { path: { slug } } })
      .then(({ data }) => (data ? setSample(data) : setNotFound(true)))
      .catch(() => setNotFound(true));
  }, [slug]);
  const save = useCallback(
    async (scene: Scene): Promise<SaveOutcome> => {
      if (!sample) return { ok: false, conflict: false };
      const { response } = await api.PUT("/v1/admin/samples/{id}/scene", {
        params: { path: { id: sample.id } },
        body: { scene: scene as unknown as Record<string, unknown> },
      });
      return response.ok ? { ok: true } : { ok: false, conflict: false };
    },
    [sample],
  );
  const initialScene = useMemo(
    () => (sample ? (sample.scene as unknown as Scene) : null),
    [sample],
  );
  if (notFound) return <Alert variant="error">{t("notFound")}</Alert>;
  if (!sample || !initialScene) return <Spinner label={t("loading")} />;
  return (
    <div className="-m-6 h-[calc(100dvh-0px)]">
      <PlanEditor
        initialScene={initialScene}
        title={locale === "ar" ? sample.nameAr : sample.nameEn}
        backHref="/admin/samples"
        save={save}
      />
    </div>
  );
}

export function AdminSampleEditorPage({ slug }: { slug: string }) {
  return <RequireAuth roles={["admin"]}>{() => <AdminSampleEditor slug={slug} />}</RequireAuth>;
}

/** Read-only view of a shared design: no sign-in needed; view, measure and see the price. */
export function SharedDesignPage({ token }: { token: string }) {
  const t = useTranslations("planner");
  const [design, setDesign] = useState<Schemas["SharedDesignDto"] | null>(null);
  const [notFound, setNotFound] = useState(false);
  useEffect(() => {
    publicApi
      .GET("/v1/shared/{token}", { params: { path: { token } } })
      .then(({ data }) => (data ? setDesign(data) : setNotFound(true)))
      .catch(() => setNotFound(true));
  }, [token]);
  const initialScene = useMemo(
    () => (design ? (design.scene as unknown as Scene) : null),
    [design],
  );
  if (notFound)
    return (
      <Alert variant="error" className="m-6">
        {t("shareNotFound")}
      </Alert>
    );
  if (!design || !initialScene) return <Spinner label={t("loading")} className="m-6" />;
  return (
    <PlanEditor
      initialScene={initialScene}
      title={design.homeName}
      backHref="/"
      backLabel={t("backToStore")}
      readOnly
      tourHref={`/s/${token}/tour`}
      shareToken={token}
    />
  );
}
