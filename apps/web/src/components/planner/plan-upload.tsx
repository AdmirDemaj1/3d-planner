"use client";

import { Alert, Badge, Button, Field, Input, Spinner } from "@homecraft/ui";
import {
  formatAreaM2,
  formatLength,
  isPlausibleScale,
  mmPerPxFromLine,
  planFromPixels,
  planSummary,
} from "@homecraft/geometry";
import { FileUp, Ruler, Scissors } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { type MouseEvent, useEffect, useMemo, useRef, useState } from "react";
import { RequireAuth } from "@/components/auth/require-auth";
import { Link, useRouter } from "@/i18n/navigation";
import { api, authorizedFetch } from "@/lib/auth/session";
import { type AiJob, type RecognizedPlan, recognitionOf, useAiJob } from "@/planner/ai-jobs";

const MAX_BYTES = 20 * 1024 * 1024;
const ACCEPTED = ".png,.jpg,.jpeg,.pdf,image/png,image/jpeg,application/pdf";
/** Elements below this confidence are highlighted for checking. */
const LOW_CONFIDENCE = 0.6;
const KNOWN_WARNINGS = new Set([
  "llm_unavailable",
  "llm_auth_failed",
  "llm_rate_limited",
  "llm_error",
  "llm_unreachable",
  "llm_refused",
  "llm_unparseable",
  "scale_unknown",
  "no_walls_found",
  "no_closed_rooms",
  "deskewed",
  "diagonal_walls_low_confidence",
]);

type Calibration =
  | { source: "dimension_text"; mmPerPx: number }
  | { source: "user_line"; mmPerPx: number; referenceMm: number };

function UploadStep({ onCreated }: { onCreated: (job: AiJob) => void }) {
  const t = useTranslations("planner.upload");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function send(file: File) {
    setError(null);
    if (file.size > MAX_BYTES) return setError(t("errors.tooLarge"));
    if (
      !/\.(png|jpe?g|pdf)$/i.test(file.name) &&
      !/^(image\/(png|jpeg)|application\/pdf)$/.test(file.type)
    ) {
      return setError(t("errors.type"));
    }
    const body = new FormData();
    body.append("file", file);
    setPending(true);
    try {
      const res = await authorizedFetch("/v1/ai-jobs/plan-recognition", { method: "POST", body });
      if (res.status === 202) return onCreated((await res.json()) as AiJob);
      setError(
        res.status === 429
          ? t("errors.rateLimited")
          : res.status === 400
            ? t("errors.type")
            : t("errors.generic"),
      );
    } catch {
      setError(t("errors.generic"));
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="grid max-w-xl gap-4">
      <p className="text-muted-foreground">{t("intro")}</p>
      <label
        className="grid cursor-pointer place-items-center gap-2 rounded-lg border-2 border-dashed border-border p-10 text-center hover:border-primary"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const file = e.dataTransfer.files[0];
          if (file) void send(file);
        }}
      >
        <FileUp aria-hidden className="size-8 text-muted-foreground" />
        <span className="font-medium">{pending ? t("uploading") : t("choose")}</span>
        <span className="text-sm text-muted-foreground">{t("formats")}</span>
        <input
          ref={input}
          type="file"
          accept={ACCEPTED}
          className="sr-only"
          data-testid="plan-file"
          disabled={pending}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void send(file);
            e.target.value = "";
          }}
        />
      </label>
      <ul className="list-disc ps-5 text-sm text-muted-foreground">
        <li>{t("tips.straight")}</li>
        <li>{t("tips.dimensions")}</li>
        <li>{t("tips.privacy")}</li>
      </ul>
      {error ? (
        <Alert variant="error" data-testid="upload-error">
          {error}
        </Alert>
      ) : null}
    </section>
  );
}

function ProgressStep({ job }: { job: AiJob }) {
  const t = useTranslations("planner.upload");
  const pct = Math.round(job.progress * 100);
  const stage = job.stage ?? "queued";
  const known = [
    "queued",
    "starting",
    "preprocess",
    "walls",
    "rooms",
    "reading_text",
    "scale",
    "retrying",
    "done",
  ];
  return (
    <section className="grid max-w-xl gap-3" data-testid="recognition-progress">
      <p className="font-medium">{t("recognising", { name: job.inputName ?? "" })}</p>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-label={t("progress")}
        className="h-2 overflow-hidden rounded bg-muted"
      >
        <div
          className="h-full bg-primary transition-[width]"
          style={{ width: `${Math.max(pct, 3)}%` }}
        />
      </div>
      <p
        className="text-sm text-muted-foreground"
        data-testid="recognition-stage"
        aria-live="polite"
      >
        {known.includes(stage) ? t(`stages.${stage}`) : stage}
      </p>
    </section>
  );
}

function useJobImage(id: string): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let revoked = false;
    let objectUrl: string | null = null;
    void authorizedFetch(`/v1/ai-jobs/${id}/image`).then(async (res) => {
      if (!res.ok || revoked) return;
      objectUrl = URL.createObjectURL(await res.blob());
      setUrl(objectUrl);
    });
    return () => {
      revoked = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id]);
  return url;
}

function ReviewStep({ job, plan }: { job: AiJob; plan: RecognizedPlan }) {
  const t = useTranslations("planner.upload");
  const tp = useTranslations("planner");
  const router = useRouter();
  const image = useJobImage(job.id);
  const svg = useRef<SVGSVGElement>(null);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [tool, setTool] = useState<"walls" | "line">(plan.scale ? "walls" : "line");
  const [line, setLine] = useState<[number, number][]>([]);
  const [lengthCm, setLengthCm] = useState("");
  const [calibration, setCalibration] = useState<Calibration | null>(
    plan.scale && isPlausibleScale(plan.scale.mmPerPx)
      ? { source: "dimension_text", mmPerPx: plan.scale.mmPerPx }
      : null,
  );
  const [name, setName] = useState(
    () => (job.inputName ?? "").replace(/\.[a-z0-9]+$/i, "").slice(0, 100) || tp("defaultHomeName"),
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const geometry = useMemo(() => {
    if (!calibration) return null;
    try {
      return planFromPixels(plan, { mmPerPx: calibration.mmPerPx, excludeWallIds: [...excluded] });
    } catch {
      return null;
    }
  }, [plan, calibration, excluded]);
  const summary = geometry ? planSummary(geometry) : null;
  const lowCount =
    plan.walls.filter((w) => w.confidence < LOW_CONFIDENCE).length +
    plan.openings.filter((o) => o.confidence < LOW_CONFIDENCE).length;

  function toPlan(e: MouseEvent<SVGElement>): [number, number] | null {
    const el = svg.current;
    const ctm = el?.getScreenCTM();
    if (!el || !ctm) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    return [p.x, p.y];
  }

  function clickCanvas(e: MouseEvent<SVGSVGElement>) {
    if (tool !== "line") return;
    const p = toPlan(e);
    if (!p) return;
    setLine((l) => (l.length >= 2 ? [p] : [...l, p]));
  }

  function applyLine() {
    const mm = Math.round(Number(lengthCm.replace(",", ".")) * 10);
    const value = line.length === 2 ? mmPerPxFromLine(line[0]!, line[1]!, mm) : null;
    if (!value) return setError(t("errors.calibration"));
    setError(null);
    setCalibration({ source: "user_line", mmPerPx: value, referenceMm: mm });
    setTool("walls");
  }

  async function accept() {
    if (!calibration) return;
    setPending(true);
    setError(null);
    const { data, response } = await api.POST("/v1/ai-jobs/{id}/accept", {
      params: { path: { id: job.id } },
      body: {
        name: name.trim() || tp("defaultHomeName"),
        mmPerPx: calibration.mmPerPx,
        calibrationSource: calibration.source,
        ...(calibration.source === "user_line" ? { referenceMm: calibration.referenceMm } : {}),
        excludeWallIds: [...excluded],
      },
    });
    setPending(false);
    if (data) router.push(`/planner/${data.designs[0]!.id}`);
    else setError(response.status === 409 ? t("errors.alreadyAccepted") : t("errors.generic"));
  }

  const W = plan.imageWidth;
  const H = plan.imageHeight;
  const stroke = Math.max(2, Math.round(Math.max(W, H) / 400));
  const wallColour = (id: string, c: number) =>
    excluded.has(id) ? "#9ca3af" : c < LOW_CONFIDENCE ? "#ea580c" : "#16a34a";

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
      <section className="grid content-start gap-3">
        <div role="toolbar" aria-label={t("tools")} className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant={tool === "walls" ? "default" : "outline"}
            aria-pressed={tool === "walls"}
            onClick={() => setTool("walls")}
            data-testid="tool-remove-walls"
          >
            <Scissors aria-hidden className="size-4" />
            {t("removeWalls")}
          </Button>
          <Button
            size="sm"
            variant={tool === "line" ? "default" : "outline"}
            aria-pressed={tool === "line"}
            onClick={() => setTool("line")}
            data-testid="tool-calibrate"
          >
            <Ruler aria-hidden className="size-4" />
            {t("calibrateByHand")}
          </Button>
          <span className="ms-auto flex items-center gap-3 text-xs">
            <span className="flex items-center gap-1">
              <span className="inline-block h-1 w-4 bg-[#16a34a]" />
              {t("legend.confident")}
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-1 w-4 bg-[#ea580c]" />
              {t("legend.check")}
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-1 w-4 bg-[#9ca3af]" />
              {t("legend.removed")}
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-1 w-4 bg-[#a16207]" />
              {t("legend.door")}
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-1 w-4 bg-[#2563eb]" />
              {t("legend.window")}
            </span>
          </span>
        </div>
        <p className="text-sm text-muted-foreground">
          {tool === "line" ? t("lineHint") : t("wallsHint")}
        </p>
        <div
          className="relative overflow-hidden rounded-lg border border-border bg-white"
          dir="ltr"
        >
          {image ? (
            // eslint-disable-next-line @next/next/no-img-element -- private blob URL
            <img
              src={image}
              alt={t("imageAlt")}
              className="block w-full select-none"
              draggable={false}
            />
          ) : (
            <div style={{ aspectRatio: `${W} / ${H}` }} className="w-full animate-pulse bg-muted" />
          )}
          <svg
            ref={svg}
            viewBox={`0 0 ${W} ${H}`}
            className={`absolute inset-0 h-full w-full ${tool === "line" ? "cursor-crosshair" : ""}`}
            onClick={clickCanvas}
            data-testid="recognition-overlay"
            data-width={W}
            data-height={H}
            role="img"
            aria-label={t("overlayLabel")}
          >
            {plan.rooms.map((r) => (
              <g key={r.id}>
                <polygon
                  points={r.polygon.map((p) => p.join(",")).join(" ")}
                  fill="#16a34a"
                  fillOpacity={0.07}
                />
              </g>
            ))}
            {plan.walls.map((w) => (
              <line
                key={w.id}
                x1={w.a[0]}
                y1={w.a[1]}
                x2={w.b[0]}
                y2={w.b[1]}
                stroke={wallColour(w.id, w.confidence)}
                strokeOpacity={0.85}
                strokeWidth={Math.max(stroke, w.thicknessPx * 0.6)}
                strokeDasharray={excluded.has(w.id) ? `${stroke * 3} ${stroke * 2}` : undefined}
                className={tool === "walls" ? "cursor-pointer" : "pointer-events-none"}
                data-testid="detected-wall"
                data-wall-id={w.id}
                data-low={w.confidence < LOW_CONFIDENCE ? "true" : undefined}
                data-excluded={excluded.has(w.id) ? "true" : undefined}
                onClick={(e) => {
                  if (tool !== "walls") return;
                  e.stopPropagation();
                  setExcluded((s) => {
                    const next = new Set(s);
                    if (next.has(w.id)) next.delete(w.id);
                    else next.add(w.id);
                    return next;
                  });
                }}
              >
                <title>{t("wallTitle", { confidence: Math.round(w.confidence * 100) })}</title>
              </line>
            ))}
            {plan.openings.map((o) => {
              const w = plan.walls.find((x) => x.id === o.wallId);
              if (!w) return null;
              const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) || 1;
              const dx = (w.b[0] - w.a[0]) / len;
              const dy = (w.b[1] - w.a[1]) / len;
              const a = [w.a[0] + dx * o.offsetPx, w.a[1] + dy * o.offsetPx];
              const b = [a[0]! + dx * o.widthPx, a[1]! + dy * o.widthPx];
              return (
                <line
                  key={o.id}
                  x1={a[0]}
                  y1={a[1]}
                  x2={b[0]}
                  y2={b[1]}
                  stroke={
                    o.confidence < LOW_CONFIDENCE
                      ? "#ea580c"
                      : o.type === "door"
                        ? "#a16207"
                        : "#2563eb"
                  }
                  strokeWidth={stroke * 2}
                  className="pointer-events-none"
                  data-testid="detected-opening"
                  data-type={o.type}
                />
              );
            })}
            {plan.dimensions.map((d, i) => (
              <line
                key={i}
                x1={d.a[0]}
                y1={d.a[1]}
                x2={d.b[0]}
                y2={d.b[1]}
                stroke="#7c3aed"
                strokeWidth={stroke}
                strokeDasharray={`${stroke * 2} ${stroke}`}
                className="pointer-events-none"
              />
            ))}
            {line.map((p, i) => (
              <circle
                key={i}
                cx={p[0]}
                cy={p[1]}
                r={stroke * 2.5}
                fill="#dc2626"
                className="pointer-events-none"
              />
            ))}
            {line.length === 2 ? (
              <line
                x1={line[0]![0]}
                y1={line[0]![1]}
                x2={line[1]![0]}
                y2={line[1]![1]}
                stroke="#dc2626"
                strokeWidth={stroke}
                className="pointer-events-none"
                data-testid="calibration-line"
              />
            ) : null}
          </svg>
        </div>
      </section>

      <aside className="grid content-start gap-4">
        <div className="grid gap-1 text-sm">
          <p data-testid="detected-counts">
            {t("found", {
              walls: plan.walls.length,
              openings: plan.openings.length,
              rooms: plan.rooms.length,
            })}
          </p>
          {lowCount ? (
            <p className="text-orange-700">{t("lowConfidence", { count: lowCount })}</p>
          ) : null}
          {plan.warnings
            .filter((w) => KNOWN_WARNINGS.has(w) && w !== "scale_unknown")
            .map((w) => (
              <p key={w} className="text-muted-foreground" data-testid="recognition-warning">
                {t(`warnings.${w}`)}
              </p>
            ))}
        </div>

        <section
          className="grid gap-2 rounded-lg border border-border p-3"
          data-testid="calibration-panel"
        >
          <h2 className="font-semibold">{t("scaleTitle")}</h2>
          {calibration ? (
            <p className="text-sm" data-testid="calibration-status">
              {calibration.source === "dimension_text"
                ? t("scaleFromText", { samples: plan.scale?.samples ?? 0 })
                : t("scaleFromLine", { length: formatLength(calibration.referenceMm, "cm") })}
              <Badge className="ms-2">{t("calibrated")}</Badge>
            </p>
          ) : (
            <Alert variant="warning" data-testid="calibration-required">
              {t("calibrationRequired")}
            </Alert>
          )}
          {tool === "line" ? (
            <div className="grid gap-2">
              <p className="text-sm text-muted-foreground">
                {line.length < 2 ? t("linePoints", { count: line.length }) : t("lineReady")}
              </p>
              <Field id="calibration-length" label={t("knownLength")}>
                <Input
                  id="calibration-length"
                  inputMode="decimal"
                  dir="ltr"
                  value={lengthCm}
                  onChange={(e) => setLengthCm(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && applyLine()}
                  placeholder="90"
                  data-testid="calibration-length"
                />
              </Field>
              <Button
                size="sm"
                onClick={applyLine}
                disabled={line.length < 2 || !lengthCm}
                data-testid="apply-calibration"
              >
                {t("applyCalibration")}
              </Button>
            </div>
          ) : null}
        </section>

        {summary && geometry ? (
          <section className="grid gap-2" data-testid="recognition-summary">
            <h2 className="font-semibold">{t("checkTitle")}</h2>
            <p className="text-sm text-muted-foreground">{t("checkHint")}</p>
            <ul className="grid gap-1 text-sm">
              {geometry.rooms.map((r, i) => (
                <li key={r.id} className="flex justify-between gap-2" data-testid="summary-room">
                  <span>{r.name || tp(`roomTypes.${r.type}`)}</span>
                  <span dir="ltr">{formatAreaM2(summary.rooms[i]!.areaMm2)}</span>
                </li>
              ))}
              <li className="flex justify-between border-t border-border pt-1 font-medium">
                <span>{tp("total")}</span>
                <span dir="ltr" data-testid="upload-total-area">
                  {formatAreaM2(summary.totalAreaMm2)}
                </span>
              </li>
            </ul>
            <p className="text-sm text-muted-foreground" data-testid="longest-wall">
              {t("longestWall", { length: formatLength(summary.longestWallMm, "m") })}
            </p>
          </section>
        ) : null}

        <Field id="upload-home-name" label={tp("homeName")}>
          <Input
            id="upload-home-name"
            value={name}
            maxLength={100}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        {error ? (
          <Alert variant="error" data-testid="accept-error">
            {error}
          </Alert>
        ) : null}
        <Button
          onClick={accept}
          disabled={!calibration || !geometry || geometry.walls.length === 0 || pending}
          data-testid="accept-plan"
        >
          {pending ? t("creating") : t("accept")}
        </Button>
        <p className="text-xs text-muted-foreground">{t("acceptHint")}</p>
      </aside>
    </div>
  );
}

function Upload() {
  const t = useTranslations("planner.upload");
  const params = useSearchParams();
  const router = useRouter();
  const [jobId, setJobId] = useState<string | null>(params.get("job"));
  const { job, error } = useAiJob(jobId);
  const plan = recognitionOf(job);

  return (
    <div className="mx-auto grid max-w-6xl gap-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">{t("title")}</h1>
        <Link href="/planner" className="text-sm text-primary hover:underline">
          {t("back")}
        </Link>
      </div>
      {!jobId ? (
        <UploadStep
          onCreated={(created) => {
            setJobId(created.id);
            router.replace(`/planner/upload?job=${created.id}`);
          }}
        />
      ) : error ? (
        <Alert variant="error">{t("errors.notFound")}</Alert>
      ) : !job ? (
        <Spinner label={t("progress")} />
      ) : job.status === "failed" ? (
        <section className="grid max-w-xl gap-3">
          <Alert variant="error" data-testid="recognition-failed">
            {job.error &&
            [
              "UNREADABLE_IMAGE",
              "UNREADABLE_PDF",
              "EMPTY_PDF",
              "BLANK_IMAGE",
              "IMAGE_TOO_SMALL",
              "TIMEOUT",
            ].includes(job.error.code)
              ? t(`failures.${job.error.code}`)
              : t("failures.generic")}
          </Alert>
          <Button
            variant="outline"
            onClick={() => {
              setJobId(null);
              router.replace("/planner/upload");
            }}
          >
            {t("tryAnother")}
          </Button>
        </section>
      ) : plan ? (
        <ReviewStep job={job} plan={plan} />
      ) : (
        <ProgressStep job={job} />
      )}
    </div>
  );
}

export function PlanUploadPage() {
  return <RequireAuth>{() => <Upload />}</RequireAuth>;
}
