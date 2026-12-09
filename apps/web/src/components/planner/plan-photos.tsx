"use client";

import { Alert, Badge, Button, Field, Input, Select, Spinner } from "@homecraft/ui";
import {
  type PhotoRoomEstimate,
  PhotoRoomError,
  type PhotoTaps,
  type RoomMeasurement,
  formatAreaM2,
  formatLength,
  reconstructPhotoRoom,
} from "@homecraft/geometry";
import { Camera, Trash2, Undo2 } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { type MouseEvent, useEffect, useMemo, useRef, useState } from "react";
import { RequireAuth } from "@/components/auth/require-auth";
import { Link, useRouter } from "@/i18n/navigation";
import { api, authorizedFetch } from "@/lib/auth/session";
import { type AiJob, useAiJob } from "@/planner/ai-jobs";

const MAX_PHOTOS = 6;
const MAX_BYTES = 15 * 1024 * 1024;
const LOW_CONFIDENCE = 0.85;
const ROOM_TYPES = [
  "living",
  "bedroom",
  "kids",
  "kitchen",
  "dining",
  "bathroom",
  "office",
  "hallway",
  "storage",
  "laundry",
  "other",
] as const;

interface PhotoResult {
  index: number;
  width: number;
  height: number;
  f: number | null;
  cx: number | null;
  cy: number | null;
  rWc: number[][] | null;
  confidence: number;
  error?: string | null;
}
interface RoomPhotosResult {
  photos: PhotoResult[];
  style: {
    summary: string;
    styles: string[];
    colours: string[];
    materials: string[];
    existingItems: string[];
  } | null;
  warnings: string[];
}
interface Tap {
  floor: [number, number][];
  ceiling: { corner: number; point: [number, number] } | null;
}
interface KeepItem {
  name: string;
  width: string;
  depth: string;
  height: string;
}

// ---------------------------------------------------------------------------
// Step 1: guided capture and upload
// ---------------------------------------------------------------------------

function UploadStep({ onCreated }: { onCreated: (job: AiJob) => void }) {
  const t = useTranslations("planner.photos");
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const previews = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files]);
  useEffect(() => () => previews.forEach((u) => URL.revokeObjectURL(u)), [previews]);

  function add(list: FileList | null) {
    if (!list) return;
    const next = [...files, ...Array.from(list)].slice(0, MAX_PHOTOS);
    if (next.some((f) => f.size > MAX_BYTES)) return setError(t("errors.tooLarge"));
    setError(null);
    setFiles(next);
  }

  async function send() {
    const body = new FormData();
    files.forEach((f) => body.append("photos", f));
    setPending(true);
    try {
      const res = await authorizedFetch("/v1/ai-jobs/room-photos", { method: "POST", body });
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
    <section className="grid max-w-3xl gap-4">
      <div className="rounded-lg border border-border bg-muted/40 p-4 text-sm">
        <h2 className="mb-2 font-semibold">{t("guide.title")}</h2>
        <ol className="grid list-decimal gap-1 ps-5">
          <li>{t("guide.corner")}</li>
          <li>{t("guide.corners")}</li>
          <li>{t("guide.turn")}</li>
          <li>{t("guide.height")}</li>
          <li>{t("guide.wide")}</li>
        </ol>
        <p className="mt-2 text-muted-foreground">
          {t("guide.onePhoto")}{" "}
          <Link href="/planner/upload" className="text-primary underline">
            {t("uploadPlanInstead")}
          </Link>
        </p>
      </div>
      <label className="grid cursor-pointer place-items-center gap-2 rounded-lg border-2 border-dashed border-border p-8 text-center hover:border-primary">
        <Camera aria-hidden className="size-8 text-muted-foreground" />
        <span className="font-medium">{t("choose")}</span>
        <span className="text-sm text-muted-foreground">{t("formats")}</span>
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          capture="environment"
          multiple
          className="sr-only"
          data-testid="room-photo-files"
          onChange={(e) => {
            add(e.target.files);
            e.target.value = "";
          }}
        />
      </label>
      {files.length ? (
        <ol className="grid grid-cols-2 gap-3 sm:grid-cols-3" data-testid="room-photo-list">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="grid gap-1 text-sm">
              {/* eslint-disable-next-line @next/next/no-img-element -- local preview */}
              <img src={previews[i]} alt="" className="aspect-[4/3] w-full rounded object-cover" />
              <span className="flex items-center justify-between">
                {t("wallN", { n: i + 1 })}
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={t("removePhoto", { n: i + 1 })}
                  onClick={() => setFiles(files.filter((_, j) => j !== i))}
                >
                  <Trash2 aria-hidden className="size-4" />
                </Button>
              </span>
            </li>
          ))}
        </ol>
      ) : null}
      {error ? (
        <Alert variant="error" data-testid="photos-error">
          {error}
        </Alert>
      ) : null}
      <Button onClick={send} disabled={files.length === 0 || pending} data-testid="analyse-photos">
        {pending ? t("uploading") : t("analyse", { count: files.length })}
      </Button>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Step 2: tap corners, measure, confirm
// ---------------------------------------------------------------------------

function useJobPhoto(id: string, index: number): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let objectUrl: string | null = null;
    let cancelled = false;
    void authorizedFetch(`/v1/ai-jobs/${id}/photos/${index}`).then(async (res) => {
      if (!res.ok || cancelled) return;
      objectUrl = URL.createObjectURL(await res.blob());
      setUrl(objectUrl);
    });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id, index]);
  return url;
}

function PhotoTapper({
  jobId,
  photo,
  tap,
  onChange,
}: {
  jobId: string;
  photo: PhotoResult;
  tap: Tap;
  onChange: (tap: Tap) => void;
}) {
  const t = useTranslations("planner.photos");
  const image = useJobPhoto(jobId, photo.index);
  const svg = useRef<SVGSVGElement>(null);
  const [mode, setMode] = useState<"floor" | "ceiling">("floor");
  const usable = photo.f !== null && photo.rWc !== null;
  const r = Math.max(4, photo.width / 160);

  function click(e: MouseEvent<SVGSVGElement>) {
    const ctm = svg.current?.getScreenCTM();
    if (!ctm || !usable) return;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    const point: [number, number] = [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10];
    if (mode === "floor") {
      if (tap.floor.length >= 4) return;
      onChange({ ...tap, floor: [...tap.floor, point] });
    } else if (tap.floor.length) {
      // The ceiling corner sits above the floor corner nearest in x.
      const corner = tap.floor.reduce(
        (best, q, i) =>
          Math.abs(q[0] - point[0]) < Math.abs(tap.floor[best]![0] - point[0]) ? i : best,
        0,
      );
      onChange({ ...tap, ceiling: { corner, point } });
      setMode("floor");
    }
  }

  return (
    <figure className="grid gap-2" data-testid="tap-photo" data-index={photo.index}>
      <figcaption className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">{t("wallN", { n: photo.index + 1 })}</span>
        {!usable ? (
          <Badge className="bg-red-100 text-red-800">{t("unusable")}</Badge>
        ) : photo.confidence < LOW_CONFIDENCE ? (
          <Badge className="bg-orange-100 text-orange-800" data-testid="low-confidence">
            {t("lowConfidence")}
          </Badge>
        ) : null}
        <span className="ms-auto flex gap-1">
          <Button
            size="sm"
            variant={mode === "floor" ? "default" : "outline"}
            onClick={() => setMode("floor")}
            disabled={!usable}
          >
            {t("floorCorners")}
          </Button>
          <Button
            size="sm"
            variant={mode === "ceiling" ? "default" : "outline"}
            onClick={() => setMode("ceiling")}
            disabled={!usable || !tap.floor.length}
            data-testid="tap-ceiling"
          >
            {t("ceilingCorner")}
          </Button>
          <Button
            size="icon"
            variant="ghost"
            aria-label={t("undoTap")}
            onClick={() =>
              onChange(
                tap.ceiling ? { ...tap, ceiling: null } : { ...tap, floor: tap.floor.slice(0, -1) },
              )
            }
          >
            <Undo2 aria-hidden className="size-4" />
          </Button>
        </span>
      </figcaption>
      <div className="relative overflow-hidden rounded-lg border border-border bg-muted" dir="ltr">
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element -- private blob URL
          <img
            src={image}
            alt={t("photoAlt", { n: photo.index + 1 })}
            className="block w-full select-none"
            draggable={false}
          />
        ) : (
          <div
            style={{ aspectRatio: `${photo.width} / ${photo.height}` }}
            className="w-full animate-pulse"
          />
        )}
        <svg
          ref={svg}
          viewBox={`0 0 ${photo.width} ${photo.height}`}
          className="absolute inset-0 h-full w-full cursor-crosshair"
          onClick={click}
          data-testid="tap-overlay"
          data-width={photo.width}
        >
          {tap.floor.length >= 2 ? (
            <polyline
              points={tap.floor.map((p) => p.join(",")).join(" ")}
              fill="none"
              stroke="#16a34a"
              strokeWidth={r / 1.5}
            />
          ) : null}
          {tap.floor.map((p, i) => (
            <g key={i}>
              <circle cx={p[0]} cy={p[1]} r={r} fill="#16a34a" stroke="white" strokeWidth={r / 3} />
              <text
                x={p[0] + r * 1.5}
                y={p[1] - r}
                fontSize={r * 3}
                fill="#16a34a"
                stroke="white"
                strokeWidth={r / 4}
                paintOrder="stroke"
              >
                {i + 1}
              </text>
            </g>
          ))}
          {tap.ceiling ? (
            <>
              <line
                x1={tap.floor[tap.ceiling.corner]?.[0]}
                y1={tap.floor[tap.ceiling.corner]?.[1]}
                x2={tap.ceiling.point[0]}
                y2={tap.ceiling.point[1]}
                stroke="#2563eb"
                strokeWidth={r / 1.5}
                strokeDasharray={`${r} ${r}`}
              />
              <circle
                cx={tap.ceiling.point[0]}
                cy={tap.ceiling.point[1]}
                r={r}
                fill="#2563eb"
                stroke="white"
                strokeWidth={r / 3}
              />
            </>
          ) : null}
        </svg>
      </div>
      <p className="text-xs text-muted-foreground">
        {mode === "floor" ? t("floorHint") : t("ceilingHint")}
      </p>
    </figure>
  );
}

function ReviewStep({ job, result }: { job: AiJob; result: RoomPhotosResult }) {
  const t = useTranslations("planner.photos");
  const tp = useTranslations("planner");
  const router = useRouter();
  const [taps, setTaps] = useState<Tap[]>(() =>
    result.photos.map(() => ({ floor: [], ceiling: null })),
  );
  const [kind, setKind] = useState<"wall_length" | "ceiling_height">("wall_length");
  const [wall, setWall] = useState(0);
  const [valueCm, setValueCm] = useState("");
  const [name, setName] = useState(tp("defaultHomeName"));
  const [roomType, setRoomType] = useState<(typeof ROOM_TYPES)[number]>("living");
  const [summary, setSummary] = useState(result.style?.summary ?? "");
  const [styles, setStyles] = useState((result.style?.styles ?? []).join(", "));
  const [colours, setColours] = useState((result.style?.colours ?? []).join(", "));
  const [materials, setMaterials] = useState((result.style?.materials ?? []).join(", "));
  const [keep, setKeep] = useState<KeepItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const photoTaps: PhotoTaps[] = useMemo(
    () =>
      result.photos.flatMap((p, i) => {
        const tap = taps[i]!;
        if (tap.floor.length < 2 || p.f === null || p.cx === null || p.cy === null || !p.rWc)
          return [];
        return [
          {
            camera: { f: p.f, cx: p.cx, cy: p.cy, rWc: p.rWc },
            floor: tap.floor,
            wall: p.index % 4,
            ceiling: tap.ceiling,
            confidence: p.confidence,
          },
        ];
      }),
    [result.photos, taps],
  );
  const mm = Math.round(Number(valueCm.replace(",", ".")) * 10);
  const measurement: RoomMeasurement | null = useMemo(
    () => (mm > 0 ? (kind === "wall_length" ? { kind, mm, wall } : { kind, mm }) : null),
    [kind, mm, wall],
  );
  const preview: { estimate: PhotoRoomEstimate } | { error: string } | null = useMemo(() => {
    if (!measurement || photoTaps.length === 0) return null;
    try {
      return { estimate: reconstructPhotoRoom(photoTaps, measurement) };
    } catch (e) {
      return { error: e instanceof PhotoRoomError ? e.code : "UNKNOWN" };
    }
  }, [photoTaps, measurement]);
  const estimate = preview && "estimate" in preview ? preview.estimate : null;
  const list = (s: string) =>
    s
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);

  async function accept() {
    if (!measurement || !estimate) return;
    setPending(true);
    setError(null);
    const keepItems = keep
      .map((k) => ({
        name: k.name.trim(),
        widthMm: Math.round(Number(k.width) * 10),
        depthMm: Math.round(Number(k.depth) * 10),
        heightMm: Math.round(Number(k.height) * 10),
      }))
      .filter((k) => k.name && k.widthMm > 0 && k.depthMm > 0 && k.heightMm > 0);
    const { data, response } = await api.POST("/v1/ai-jobs/{id}/accept-room", {
      params: { path: { id: job.id } },
      body: {
        name: name.trim() || tp("defaultHomeName"),
        roomType,
        taps: result.photos.flatMap((p, i) =>
          taps[i]!.floor.length >= 2
            ? [{ photo: p.index, floor: taps[i]!.floor, ceiling: taps[i]!.ceiling }]
            : [],
        ),
        measurement: measurement as unknown as Record<string, never>,
        style: {
          ...(summary.trim() ? { summary: summary.trim().slice(0, 200) } : {}),
          styles: list(styles).slice(0, 5),
          colours: list(colours).slice(0, 8),
          materials: list(materials).slice(0, 8),
        },
        keepItems,
      },
    });
    setPending(false);
    if (data) router.push(`/planner/${data.designs[0]!.id}`);
    else setError(response.status === 409 ? t("errors.alreadyAccepted") : t("errors.generic"));
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
      <section className="grid content-start gap-6">
        <p className="text-sm text-muted-foreground">{t("tapIntro")}</p>
        {result.photos.map((p, i) => (
          <PhotoTapper
            key={p.index}
            jobId={job.id}
            photo={p}
            tap={taps[i]!}
            onChange={(tap) => setTaps((all) => all.map((x, j) => (j === i ? tap : x)))}
          />
        ))}
      </section>
      <aside className="grid content-start gap-4">
        <section
          className="grid gap-2 rounded-lg border border-border p-3"
          data-testid="measurement-panel"
        >
          <h2 className="font-semibold">{t("measurementTitle")}</h2>
          <p className="text-sm text-muted-foreground">{t("measurementHint")}</p>
          <Field id="measurement-kind" label={t("measure")}>
            <Select
              id="measurement-kind"
              value={kind === "ceiling_height" ? "ceiling" : String(wall)}
              onChange={(e) => {
                if (e.target.value === "ceiling") setKind("ceiling_height");
                else {
                  setKind("wall_length");
                  setWall(Number(e.target.value));
                }
              }}
            >
              {[0, 1, 2, 3].map((w) => (
                <option key={w} value={w}>
                  {t("wallLength", { n: w + 1 })}
                </option>
              ))}
              <option value="ceiling">{t("ceilingHeight")}</option>
            </Select>
          </Field>
          <Field id="measurement-value" label={t("lengthCm")}>
            <Input
              id="measurement-value"
              inputMode="decimal"
              dir="ltr"
              value={valueCm}
              onChange={(e) => setValueCm(e.target.value)}
              data-testid="measurement-value"
            />
          </Field>
        </section>

        <section className="grid gap-2" data-testid="room-preview">
          <h2 className="font-semibold">{t("previewTitle")}</h2>
          {estimate ? (
            <>
              <svg
                viewBox={`-200 -200 ${estimate.widthMm + 400} ${estimate.depthMm + 400}`}
                className="h-32 w-full"
                aria-hidden
              >
                <rect
                  x={0}
                  y={0}
                  width={estimate.widthMm}
                  height={estimate.depthMm}
                  fill="#16a34a22"
                  stroke="#16a34a"
                  strokeWidth={80}
                />
              </svg>
              <p
                className="text-sm"
                dir="ltr"
                data-testid="room-dimensions"
                data-width={estimate.widthMm}
                data-depth={estimate.depthMm}
              >
                {formatLength(estimate.widthMm, "m")} × {formatLength(estimate.depthMm, "m")} ·{" "}
                {formatAreaM2(estimate.widthMm * estimate.depthMm)}
              </p>
              <p className="text-sm text-muted-foreground" data-testid="room-ceiling">
                {estimate.ceilingMm
                  ? t("ceilingIs", { height: formatLength(estimate.ceilingMm, "m") })
                  : t("ceilingDefault")}
              </p>
              {estimate.warnings
                .filter(
                  (w) => w !== "assumed_equal_camera_height" || !photoTaps.some((p) => p.ceiling),
                )
                .map((w) => (
                  <p key={w} className="text-xs text-orange-700" data-testid="room-warning">
                    {t(`warnings.${w}` as "warnings.walls_disagree")}
                  </p>
                ))}
            </>
          ) : preview && "error" in preview ? (
            <Alert variant="warning" data-testid="room-error">
              {t(`reconstructErrors.${preview.error}` as "reconstructErrors.WALLS_MISSING")}
            </Alert>
          ) : (
            <p className="text-sm text-muted-foreground">{t("previewEmpty")}</p>
          )}
        </section>

        <section
          className="grid gap-2 rounded-lg border border-border p-3"
          data-testid="style-panel"
        >
          <h2 className="font-semibold">{t("styleTitle")}</h2>
          <p className="text-xs text-muted-foreground">
            {result.style ? t("styleRead") : t("styleManual")}
          </p>
          <Field id="style-summary" label={t("styleSummary")}>
            <Input
              id="style-summary"
              value={summary}
              maxLength={200}
              onChange={(e) => setSummary(e.target.value)}
              data-testid="style-summary"
            />
          </Field>
          <Field id="style-styles" label={t("styles")}>
            <Input
              id="style-styles"
              value={styles}
              onChange={(e) => setStyles(e.target.value)}
              placeholder="scandinavian, minimalist"
            />
          </Field>
          <Field id="style-colours" label={t("colours")}>
            <Input
              id="style-colours"
              value={colours}
              onChange={(e) => setColours(e.target.value)}
            />
          </Field>
          <Field id="style-materials" label={t("materials")}>
            <Input
              id="style-materials"
              value={materials}
              onChange={(e) => setMaterials(e.target.value)}
            />
          </Field>
        </section>

        <section
          className="grid gap-2 rounded-lg border border-border p-3"
          data-testid="keep-panel"
        >
          <h2 className="font-semibold">{t("keepTitle")}</h2>
          <p className="text-xs text-muted-foreground">{t("keepHint")}</p>
          {result.style?.existingItems.length ? (
            <div className="flex flex-wrap gap-1">
              {result.style.existingItems.map((item) => (
                <Button
                  key={item}
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setKeep([...keep, { name: item, width: "", depth: "", height: "" }])
                  }
                >
                  + {item}
                </Button>
              ))}
            </div>
          ) : null}
          {keep.map((k, i) => (
            <div
              key={i}
              className="grid grid-cols-[1fr_4rem_4rem_4rem_auto] items-end gap-1"
              data-testid="keep-item"
            >
              <Input
                aria-label={t("keepName")}
                value={k.name}
                onChange={(e) =>
                  setKeep(keep.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))
                }
                placeholder={t("keepName")}
              />
              {(["width", "depth", "height"] as const).map((f) => (
                <Input
                  key={f}
                  aria-label={t(`keep.${f}`)}
                  placeholder={t(`keep.${f}`)}
                  inputMode="decimal"
                  dir="ltr"
                  value={k[f]}
                  onChange={(e) =>
                    setKeep(keep.map((x, j) => (j === i ? { ...x, [f]: e.target.value } : x)))
                  }
                />
              ))}
              <Button
                size="icon"
                variant="ghost"
                aria-label={t("removeKeep")}
                onClick={() => setKeep(keep.filter((_, j) => j !== i))}
              >
                <Trash2 aria-hidden className="size-4" />
              </Button>
            </div>
          ))}
          <Button
            size="sm"
            variant="outline"
            onClick={() => setKeep([...keep, { name: "", width: "", depth: "", height: "" }])}
            data-testid="add-keep"
          >
            {t("addKeep")}
          </Button>
        </section>

        <Field id="photo-home-name" label={tp("homeName")}>
          <Input
            id="photo-home-name"
            value={name}
            maxLength={100}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field id="photo-room-type" label={tp("roomType")}>
          <Select
            id="photo-room-type"
            value={roomType}
            onChange={(e) => setRoomType(e.target.value as (typeof ROOM_TYPES)[number])}
          >
            {ROOM_TYPES.map((rt) => (
              <option key={rt} value={rt}>
                {tp(`roomTypes.${rt}`)}
              </option>
            ))}
          </Select>
        </Field>
        {error ? <Alert variant="error">{error}</Alert> : null}
        <Button onClick={accept} disabled={!estimate || pending} data-testid="accept-room">
          {pending ? t("creating") : t("accept")}
        </Button>
      </aside>
    </div>
  );
}

function Photos() {
  const t = useTranslations("planner.photos");
  const params = useSearchParams();
  const router = useRouter();
  const [jobId, setJobId] = useState<string | null>(params.get("job"));
  const { job, error } = useAiJob(jobId);
  const result =
    job?.status === "succeeded" ? (job.result as unknown as RoomPhotosResult | null) : null;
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
            router.replace(`/planner/photos?job=${created.id}`);
          }}
        />
      ) : error ? (
        <Alert variant="error">{t("errors.notFound")}</Alert>
      ) : !job ? (
        <Spinner label={t("analysing")} />
      ) : job.status === "failed" ? (
        <section className="grid max-w-xl gap-3">
          <Alert variant="error" data-testid="photos-failed">
            {t("failed")}
          </Alert>
          <Button
            variant="outline"
            onClick={() => {
              setJobId(null);
              router.replace("/planner/photos");
            }}
          >
            {t("tryAgain")}
          </Button>
        </section>
      ) : result ? (
        <ReviewStep job={job} result={result} />
      ) : (
        <section className="grid max-w-xl gap-2" data-testid="photos-progress">
          <p className="font-medium">{t("analysing")}</p>
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(job.progress * 100)}
            aria-label={t("analysing")}
            className="h-2 overflow-hidden rounded bg-muted"
          >
            <div
              className="h-full bg-primary"
              style={{ width: `${Math.max(3, Math.round(job.progress * 100))}%` }}
            />
          </div>
        </section>
      )}
    </div>
  );
}

export function PlanPhotosPage() {
  return <RequireAuth>{() => <Photos />}</RequireAuth>;
}
