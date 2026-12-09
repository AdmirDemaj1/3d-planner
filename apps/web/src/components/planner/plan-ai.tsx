"use client";

import { Alert, Button, Field, Input, Select, Spinner } from "@homecraft/ui";
import { formatAreaM2, polygonAreaMm2 } from "@homecraft/geometry";
import type { Scene } from "@homecraft/scene-schema";
import { Sparkles } from "lucide-react";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { type FormEvent, useEffect, useState } from "react";
import { RequireAuth } from "@/components/auth/require-auth";
import { Link, useRouter } from "@/i18n/navigation";
import { api } from "@/lib/auth/session";
import { formatPrice } from "@/lib/format";
import { useAiJob } from "@/planner/ai-jobs";
import { ensureVariants } from "@/planner/catalog";

const Plan3D = dynamic(() => import("./plan-3d").then((m) => m.Plan3D), {
  ssr: false,
  loading: () => <div className="h-full w-full animate-pulse bg-muted" />,
});

const STYLES = [
  "scandinavian",
  "japandi",
  "minimalist",
  "modern",
  "mid_century",
  "industrial",
  "boho",
  "coastal",
  "luxury",
  "classic",
] as const;
const COLOURS = [
  "white",
  "oak",
  "walnut",
  "grey",
  "black",
  "beige",
  "green",
  "blue",
  "brass",
] as const;
const PIECES = [
  "sofa",
  "armchair",
  "coffee_table",
  "tv_unit",
  "rug",
  "floor_lamp",
  "plant",
  "bed",
  "wardrobe",
  "desk",
  "desk_chair",
  "dining_table",
  "bookcase",
  "wall_art",
] as const;
const ROOM_USES = ["living", "bedroom", "dining", "office", "kids", "other"] as const;
const STAGES = [
  "queued",
  "starting",
  "brief",
  "plan",
  "select",
  "layout",
  "critic",
  "explain",
  "done",
  "retrying",
];

interface ProposalItem {
  itemId: string;
  variantId: string;
  title: string;
  kind: string;
  priceMinor: number;
  reason: string;
}
interface Proposal {
  tier: "budget" | "balanced" | "premium";
  title: string;
  designId: string;
  totalMinor: number;
  rationale: string;
  warnings: string[];
  items: ProposalItem[];
}
interface DesignResult {
  designId: string;
  roomId: string;
  brief: { summary: string; styles: string[] };
  proposals: Proposal[];
  warnings: string[];
}

function Chips({
  options,
  value,
  onChange,
  label,
  testid,
}: {
  options: readonly string[];
  value: string[];
  onChange: (v: string[]) => void;
  label: (o: string) => string;
  testid: string;
}) {
  return (
    <div className="flex flex-wrap gap-2" data-testid={testid}>
      {options.map((o) => {
        const on = value.includes(o);
        return (
          <button
            key={o}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((x) => x !== o) : [...value, o])}
            className={`rounded-full border px-3 py-1 text-sm ${on ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted"}`}
            data-value={o}
          >
            {label(o)}
          </button>
        );
      })}
    </div>
  );
}

function Wizard({
  designId,
  scene,
  onStarted,
}: {
  designId: string;
  scene: Scene;
  onStarted: (jobId: string) => void;
}) {
  const t = useTranslations("planner.ai");
  const tp = useTranslations("planner");
  const params = useSearchParams();
  const rooms = scene.floors[0]?.rooms ?? [];
  const [roomId, setRoomId] = useState(
    params.get("room") && rooms.some((r) => r.id === params.get("room"))
      ? params.get("room")!
      : (rooms[0]?.id ?? ""),
  );
  const room = rooms.find((r) => r.id === roomId);
  const [roomUse, setRoomUse] = useState<string>(
    room && (ROOM_USES as readonly string[]).includes(room.type) ? room.type : "living",
  );
  const [styles, setStyles] = useState<string[]>(
    scene.floors[0]?.rooms
      .find((r) => r.id === roomId)
      ?.style?.styles?.filter((s) => (STYLES as readonly string[]).includes(s)) ?? [],
  );
  const [colours, setColours] = useState<string[]>([]);
  const [must, setMust] = useState<string[]>([]);
  const [avoid, setAvoid] = useState<string[]>([]);
  const [minAed, setMinAed] = useState("5000");
  const [maxAed, setMaxAed] = useState("15000");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (room && (ROOM_USES as readonly string[]).includes(room.type)) setRoomUse(room.type);
  }, [room]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const lo = Math.round(Number(minAed) * 100);
    const hi = Math.round(Number(maxAed) * 100);
    if (!roomId) return setError(t("errors.noRoom"));
    if (!(hi >= 10_000) || !(lo >= 0) || lo > hi) return setError(t("errors.budget"));
    setPending(true);
    setError(null);
    const { data, response } = await api.POST("/v1/ai-jobs/design", {
      body: {
        designId,
        roomId,
        roomUse: roomUse as "living",
        styles,
        colours,
        mustHaves: must,
        avoid,
        budgetMinMinor: lo,
        budgetMaxMinor: hi,
        notes,
      },
    });
    setPending(false);
    if (data) onStarted(data.id);
    else setError(response.status === 429 ? t("errors.rateLimited") : t("errors.generic"));
  }

  if (!rooms.length) return <Alert variant="warning">{t("errors.noRooms")}</Alert>;
  return (
    <form onSubmit={submit} className="grid max-w-3xl gap-6" data-testid="ai-wizard">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="ai-room" label={t("room")}>
          <Select id="ai-room" value={roomId} onChange={(e) => setRoomId(e.target.value)}>
            {rooms.map((r) => (
              <option key={r.id} value={r.id}>
                {(r.name || tp(`roomTypes.${r.type}`)) +
                  " · " +
                  formatAreaM2(polygonAreaMm2(r.polygon))}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="ai-use" label={t("roomUse")}>
          <Select id="ai-use" value={roomUse} onChange={(e) => setRoomUse(e.target.value)}>
            {ROOM_USES.map((u) => (
              <option key={u} value={u}>
                {tp(`roomTypes.${u}`)}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <fieldset className="grid gap-2">
        <legend className="font-medium">{t("styles")}</legend>
        <Chips
          options={STYLES}
          value={styles}
          onChange={setStyles}
          label={(o) => t(`styleNames.${o}`)}
          testid="ai-styles"
        />
      </fieldset>
      <fieldset className="grid gap-2">
        <legend className="font-medium">{t("colours")}</legend>
        <Chips
          options={COLOURS}
          value={colours}
          onChange={setColours}
          label={(o) => t(`colourNames.${o}`)}
          testid="ai-colours"
        />
      </fieldset>
      <fieldset className="grid gap-2">
        <legend className="font-medium">{t("mustHaves")}</legend>
        <Chips
          options={PIECES}
          value={must}
          onChange={(v) => {
            setMust(v);
            setAvoid(avoid.filter((x) => !v.includes(x)));
          }}
          label={(o) => t(`pieces.${o}`)}
          testid="ai-must"
        />
      </fieldset>
      <fieldset className="grid gap-2">
        <legend className="font-medium">{t("avoid")}</legend>
        <Chips
          options={PIECES}
          value={avoid}
          onChange={(v) => {
            setAvoid(v);
            setMust(must.filter((x) => !v.includes(x)));
          }}
          label={(o) => t(`pieces.${o}`)}
          testid="ai-avoid"
        />
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="ai-min" label={t("budgetMin")}>
          <Input
            id="ai-min"
            inputMode="numeric"
            dir="ltr"
            value={minAed}
            onChange={(e) => setMinAed(e.target.value)}
            data-testid="ai-budget-min"
          />
        </Field>
        <Field id="ai-max" label={t("budgetMax")}>
          <Input
            id="ai-max"
            inputMode="numeric"
            dir="ltr"
            value={maxAed}
            onChange={(e) => setMaxAed(e.target.value)}
            data-testid="ai-budget-max"
          />
        </Field>
      </div>
      <Field id="ai-notes" label={t("notes")}>
        <textarea
          id="ai-notes"
          maxLength={500}
          rows={3}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          className="rounded-md border border-border bg-background p-2 text-sm"
          placeholder={t("notesPlaceholder")}
        />
      </Field>
      {error ? <Alert variant="error">{error}</Alert> : null}
      <Button type="submit" disabled={pending} data-testid="ai-generate">
        <Sparkles aria-hidden className="size-4" />
        {pending ? t("starting") : t("generate")}
      </Button>
      <p className="text-xs text-muted-foreground">{t("privacy")}</p>
    </form>
  );
}

function ProposalCard({
  proposal,
  roomId,
  onAccept,
  accepting,
}: {
  proposal: Proposal;
  roomId: string;
  onAccept: () => void;
  accepting: boolean;
}) {
  const t = useTranslations("planner.ai");
  const locale = useLocale();
  const [scene, setScene] = useState<Scene | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    void ensureVariants(proposal.items.map((i) => i.variantId));
    void api
      .GET("/v1/designs/{id}", { params: { path: { id: proposal.designId } } })
      .then(({ data }) => data && setScene(data.scene as unknown as Scene));
  }, [proposal]);
  const same = proposal.warnings.find((w) => w.startsWith("same_as:"));
  return (
    <article
      className="grid content-start gap-3 rounded-lg border border-border p-3"
      data-testid="ai-proposal"
      data-tier={proposal.tier}
    >
      <header className="flex items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold">{t(`tiers.${proposal.tier}`)}</h2>
        <span className="font-semibold" dir="ltr" data-testid="ai-proposal-total">
          {formatPrice(proposal.totalMinor, "AED", locale)}
        </span>
      </header>
      <div className="h-56 overflow-hidden rounded-md border border-border">
        {scene ? <Plan3D scene={scene} focusRoomId={roomId} /> : <Spinner label="" />}
      </div>
      {proposal.rationale ? <p className="text-sm">{proposal.rationale}</p> : null}
      {same ? (
        <p className="text-xs text-muted-foreground">
          {t("sameAs", { tier: t(`tiers.${same.slice(8)}`) })}
        </p>
      ) : null}
      <ul className="grid gap-1 text-sm" data-testid="ai-proposal-items">
        {proposal.items.map((it) => (
          <li key={it.itemId} className="grid gap-0.5">
            <span className="flex justify-between gap-2">
              <button
                type="button"
                className="truncate text-start underline-offset-2 hover:underline"
                onClick={() => setOpen(open === it.itemId ? null : it.itemId)}
                aria-expanded={open === it.itemId}
                title={t("whyThis")}
              >
                {it.title}
              </button>
              <span dir="ltr" className="shrink-0 text-muted-foreground">
                {formatPrice(it.priceMinor, "AED", locale)}
              </span>
            </span>
            {open === it.itemId ? (
              <span className="rounded bg-muted px-2 py-1 text-xs" data-testid="ai-why">
                {it.reason}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      <Button onClick={onAccept} disabled={accepting} data-testid="ai-accept">
        {t("accept")}
      </Button>
    </article>
  );
}

function Designer({ designId }: { designId: string }) {
  const t = useTranslations("planner.ai");
  const params = useSearchParams();
  const router = useRouter();
  const [scene, setScene] = useState<Scene | null>(null);
  const [jobId, setJobId] = useState<string | null>(params.get("job"));
  const { job } = useAiJob(jobId);
  const [accepting, setAccepting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void api
      .GET("/v1/designs/{id}", { params: { path: { id: designId } } })
      .then(({ data }) => data && setScene(data.scene as unknown as Scene));
  }, [designId]);
  const result = job?.status === "succeeded" ? (job.result as unknown as DesignResult) : null;

  async function accept(tier: Proposal["tier"]) {
    if (!jobId || !window.confirm(t("confirmAccept"))) return;
    setAccepting(true);
    const { data, response } = await api.POST("/v1/ai-jobs/{id}/accept-design", {
      params: { path: { id: jobId } },
      body: { tier },
    });
    setAccepting(false);
    if (data) router.push(`/planner/${designId}`);
    else setError(response.status === 409 ? t("errors.alreadyAccepted") : t("errors.generic"));
  }

  return (
    <div className="mx-auto grid max-w-7xl gap-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          <Sparkles aria-hidden className="size-6 text-primary" />
          {t("title")}
        </h1>
        <Link href={`/planner/${designId}`} className="text-sm text-primary hover:underline">
          {t("back")}
        </Link>
      </div>
      {!scene ? (
        <Spinner label={t("loading")} />
      ) : !jobId ? (
        <>
          <p className="max-w-3xl text-muted-foreground">{t("intro")}</p>
          <Wizard
            designId={designId}
            scene={scene}
            onStarted={(id) => {
              setJobId(id);
              router.replace(`/planner/${designId}/ai?job=${id}`);
            }}
          />
        </>
      ) : !job || job.status === "queued" || job.status === "running" ? (
        <section className="grid max-w-xl gap-2" data-testid="ai-progress">
          <p className="font-medium">{t("working")}</p>
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round((job?.progress ?? 0) * 100)}
            aria-label={t("working")}
            className="h-2 overflow-hidden rounded bg-muted"
          >
            <div
              className="h-full bg-primary transition-[width]"
              style={{ width: `${Math.max(3, Math.round((job?.progress ?? 0) * 100))}%` }}
            />
          </div>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {job?.stage && STAGES.includes(job.stage)
              ? t(`stages.${job.stage}`)
              : t("stages.queued")}
          </p>
        </section>
      ) : job.status === "failed" ? (
        <Alert variant="error" data-testid="ai-failed">
          {t("failed")}{" "}
          <button
            type="button"
            className="underline"
            onClick={() => {
              setJobId(null);
              router.replace(`/planner/${designId}/ai`);
            }}
          >
            {t("tryAgain")}
          </button>
        </Alert>
      ) : result && job.acceptedHomeId ? (
        <Alert variant="success">
          {t("alreadyAccepted")}{" "}
          <Link href={`/planner/${designId}`} className="underline">
            {t("back")}
          </Link>
        </Alert>
      ) : result ? (
        <section className="grid gap-4">
          {result.brief.summary ? (
            <p className="text-muted-foreground" data-testid="ai-brief">
              {result.brief.summary}
            </p>
          ) : null}
          {result.proposals.length === 0 ? (
            <Alert variant="warning" data-testid="ai-empty">
              {t("nothing")}
            </Alert>
          ) : (
            <div className="grid gap-4 lg:grid-cols-3" data-testid="ai-proposals">
              {result.proposals.map((p) => (
                <ProposalCard
                  key={p.tier}
                  proposal={p}
                  roomId={result.roomId}
                  onAccept={() => void accept(p.tier)}
                  accepting={accepting}
                />
              ))}
            </div>
          )}
          {error ? <Alert variant="error">{error}</Alert> : null}
          <p className="text-xs text-muted-foreground">{t("guarantee")}</p>
          <Button
            variant="outline"
            className="justify-self-start"
            onClick={() => {
              setJobId(null);
              router.replace(`/planner/${designId}/ai`);
            }}
          >
            {t("again")}
          </Button>
        </section>
      ) : null}
    </div>
  );
}

export function PlanAiPage({ designId }: { designId: string }) {
  return <RequireAuth>{() => <Designer designId={designId} />}</RequireAuth>;
}
