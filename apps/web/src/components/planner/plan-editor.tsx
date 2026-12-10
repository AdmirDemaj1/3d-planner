"use client";

import { Alert, Button, Field, Input, Select } from "@homecraft/ui";
import { formatAreaM2, polygonAreaMm2, wallLength } from "@homecraft/geometry";
import type { DoorSwing, RoomType, Scene } from "@homecraft/scene-schema";
import {
  Box,
  Copy,
  DoorOpen,
  Footprints,
  History,
  Hand,
  LayoutGrid,
  PanelTop,
  Redo2,
  Ruler,
  Sparkles,
  Square,
  Undo2,
  Waves,
} from "lucide-react";
import { useTranslations } from "next-intl";
import dynamic from "next/dynamic";
import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Link, useRouter } from "@/i18n/navigation";
import type { Command } from "@/planner/commands";
import { type Tool, type ViewMode, planner, usePlanner } from "@/planner/store";
import { fromDisplay, toDisplay } from "@/planner/units";
import {
  DesignSummary,
  FloorMaterialPicker,
  ItemProperties,
  ProductPanel,
  WallFinishPicker,
  useSceneVariants,
} from "./furnish-panels";
import { AssistantPanel, FitsHerePanel } from "./assistant-panels";
import { HistoryPanel } from "./history-panel";
import { api } from "@/lib/auth/session";
import { OwnItemsPanel } from "./own-items-panel";

// Konva touches `window`: load the canvas on the client only.
const PlanCanvas = dynamic(() => import("./plan-canvas").then((m) => m.PlanCanvas), {
  ssr: false,
  loading: () => <div className="h-full w-full animate-pulse bg-muted" />,
});
// three.js needs WebGL: client only, and only downloaded once the 3D view is shown.
const Plan3D = dynamic(() => import("./plan-3d").then((m) => m.Plan3D), {
  ssr: false,
  loading: () => <div className="h-full w-full animate-pulse bg-muted" />,
});

export type SaveOutcome = { ok: true } | { ok: false; conflict: boolean };
export type SaveState = "saved" | "unsaved" | "saving" | "error" | "conflict";

const ROOM_TYPES: RoomType[] = [
  "living",
  "bedroom",
  "kids",
  "kitchen",
  "dining",
  "bathroom",
  "office",
  "hallway",
  "balcony",
  "storage",
  "laundry",
  "outdoor",
  "other",
];
const SWINGS: DoorSwing[] = ["in-left", "in-right", "out-left", "out-right", "sliding", "none"];
const TOOLS: { tool: Tool; key: string; icon: ReactNode }[] = [
  { tool: "select", key: "v", icon: <Hand aria-hidden className="size-4" /> },
  { tool: "wall", key: "w", icon: <Waves aria-hidden className="size-4" /> },
  { tool: "room", key: "r", icon: <Square aria-hidden className="size-4" /> },
  { tool: "door", key: "d", icon: <DoorOpen aria-hidden className="size-4" /> },
  { tool: "window", key: "n", icon: <PanelTop aria-hidden className="size-4" /> },
  { tool: "measure", key: "m", icon: <Ruler aria-hidden className="size-4" /> },
  { tool: "fits", key: "f", icon: <LayoutGrid aria-hidden className="size-4" /> },
];
const VIEWS: ViewMode[] = ["2d", "split", "3d"];
type Tab = "plan" | "products" | "mine" | "assistant" | "summary" | "history";

/** Walls whose both ends are corners of the room: the room's own walls. */
function roomWallIds(floor: Scene["floors"][number], polygon: [number, number][]): string[] {
  const corner = (p: readonly [number, number]) =>
    polygon.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 1);
  return floor.walls.filter((w) => corner(w.a) && corner(w.b)).map((w) => w.id);
}

/** A length input in the user's unit that commits on Enter or blur. */
function LengthInput({
  id,
  label,
  mm,
  onCommit,
}: {
  id: string;
  label: string;
  mm: number;
  onCommit: (mm: number) => void;
}) {
  const unit = usePlanner((s) => s.unit);
  const [value, setValue] = useState(String(toDisplay(mm, unit)));
  useEffect(() => setValue(String(toDisplay(mm, unit))), [mm, unit]);
  const commit = () => {
    const next = fromDisplay(value, unit);
    if (next && next !== Math.round(mm)) onCommit(next);
    else setValue(String(toDisplay(mm, unit)));
  };
  return (
    <Field id={id} label={`${label} (${unit})`}>
      <Input
        id={id}
        inputMode="decimal"
        dir="ltr"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          }
        }}
      />
    </Field>
  );
}

function Properties() {
  const t = useTranslations("planner");
  const { scene, selection, readOnly } = usePlanner();
  const floor = scene.floors[0]!;

  if (selection?.kind === "item") return <ItemProperties key={selection.id} id={selection.id} />;
  if (readOnly) return null;

  if (selection?.kind === "wall") {
    const wall = floor.walls.find((w) => w.id === selection.id);
    if (!wall) return null;
    return (
      <section className="grid gap-3" data-testid="wall-properties">
        <h2 className="font-semibold">{t("wall")}</h2>
        <LengthInput
          id="wall-length"
          label={t("length")}
          mm={wallLength(wall)}
          onCommit={(length) => planner.dispatch({ type: "updateWall", id: wall.id, length })}
        />
        <LengthInput
          id="wall-thickness"
          label={t("thickness")}
          mm={wall.thickness}
          onCommit={(thickness) => planner.dispatch({ type: "updateWall", id: wall.id, thickness })}
        />
        <WallFinishPicker wallIds={[wall.id]} value={wall.material} label={t("wallFinish")} />
        <Button
          variant="outline"
          size="sm"
          onClick={() => planner.dispatch({ type: "deleteWall", id: wall.id })}
        >
          {t("deleteWall")}
        </Button>
      </section>
    );
  }

  if (selection?.kind === "opening") {
    const o = floor.openings.find((x) => x.id === selection.id);
    if (!o) return null;
    const update = (patch: Extract<Command, { type: "updateOpening" }>["patch"]) =>
      planner.dispatch({ type: "updateOpening", id: o.id, patch });
    return (
      <section className="grid gap-3" data-testid="opening-properties">
        <h2 className="font-semibold">{o.type === "door" ? t("door") : t("window")}</h2>
        <LengthInput
          id="opening-width"
          label={t("width")}
          mm={o.width}
          onCommit={(width) => update({ width })}
        />
        <LengthInput
          id="opening-height"
          label={t("height")}
          mm={o.height}
          onCommit={(height) => update({ height })}
        />
        {o.type === "window" ? (
          <LengthInput
            id="opening-sill"
            label={t("sillHeight")}
            mm={o.sillHeight ?? 0}
            onCommit={(sillHeight) => update({ sillHeight })}
          />
        ) : (
          <Field id="opening-swing" label={t("swing")}>
            <Select
              id="opening-swing"
              value={o.swing ?? "in-left"}
              onChange={(e) => update({ swing: e.target.value as DoorSwing })}
            >
              {SWINGS.map((s) => (
                <option key={s} value={s}>
                  {t(`swings.${s}`)}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Button
          variant="outline"
          size="sm"
          onClick={() => planner.dispatch({ type: "deleteOpening", id: o.id })}
        >
          {t("delete")}
        </Button>
      </section>
    );
  }

  if (selection?.kind === "room") {
    const room = floor.rooms.find((r) => r.id === selection.id);
    if (!room) return null;
    return (
      <section className="grid gap-3" data-testid="room-properties">
        <h2 className="font-semibold">{t("room")}</h2>
        <p className="text-sm" data-testid="room-area">
          {formatAreaM2(polygonAreaMm2(room.polygon))}
        </p>
        <RoomNameInput key={room.id} id={room.id} name={room.name ?? ""} />
        <Field id="room-type" label={t("roomType")}>
          <Select
            id="room-type"
            value={room.type}
            onChange={(e) =>
              planner.dispatch({
                type: "updateRoom",
                id: room.id,
                patch: { type: e.target.value as RoomType },
              })
            }
          >
            {ROOM_TYPES.map((rt) => (
              <option key={rt} value={rt}>
                {t(`roomTypes.${rt}`)}
              </option>
            ))}
          </Select>
        </Field>
        <FloorMaterialPicker roomId={room.id} value={room.floorMaterial} />
        {roomWallIds(floor, room.polygon).length ? (
          <WallFinishPicker
            wallIds={roomWallIds(floor, room.polygon)}
            value={floor.walls.find((w) => w.id === roomWallIds(floor, room.polygon)[0])?.material}
            label={t("roomWallFinish")}
          />
        ) : null}
      </section>
    );
  }
  return null;
}

function RoomNameInput({ id, name }: { id: string; name: string }) {
  const t = useTranslations("planner");
  const [value, setValue] = useState(name);
  useEffect(() => setValue(name), [name]);
  const commit = () =>
    value !== name && planner.dispatch({ type: "updateRoom", id, patch: { name: value } });
  return (
    <Field id="room-name" label={t("roomName")}>
      <Input
        id="room-name"
        value={value}
        maxLength={80}
        onChange={(e) => setValue(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && commit()}
      />
    </Field>
  );
}

function FloorPanel() {
  const t = useTranslations("planner");
  const { scene, selection, readOnly } = usePlanner();
  const floor = scene.floors[0]!;
  const total = floor.rooms.reduce((sum, r) => sum + polygonAreaMm2(r.polygon), 0);
  return (
    <section className="grid gap-3">
      {readOnly ? null : (
        <LengthInput
          id="ceiling-height"
          label={t("ceilingHeight")}
          mm={floor.ceilingHeight}
          onCommit={(value) => planner.dispatch({ type: "setCeilingHeight", value })}
        />
      )}
      <div>
        <h2 className="mb-1 font-semibold">{t("rooms")}</h2>
        {floor.rooms.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("noRooms")}</p>
        ) : (
          <ul className="grid gap-1 text-sm" data-testid="room-list">
            {floor.rooms.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  onClick={() => planner.select({ kind: "room", id: r.id })}
                  className={`flex w-full justify-between gap-2 rounded px-2 py-1 text-start hover:bg-muted ${selection?.id === r.id ? "bg-muted" : ""}`}
                  data-testid="room-row"
                >
                  <span>{r.name || t(`roomTypes.${r.type}`)}</span>
                  <span dir="ltr">{formatAreaM2(polygonAreaMm2(r.polygon))}</span>
                </button>
              </li>
            ))}
            <li className="flex justify-between border-t border-border px-2 pt-1 font-medium">
              <span>{t("total")}</span>
              <span dir="ltr" data-testid="total-area">
                {formatAreaM2(total)}
              </span>
            </li>
          </ul>
        )}
      </div>
    </section>
  );
}

/**
 * The 2D plan editor (Sprint 6). Loads a scene, edits it through planner commands (undo/redo for
 * every action) and autosaves through `save` (debounced; conflicts surfaced).
 */
export function PlanEditor({
  initialScene,
  title,
  backHref,
  save,
  designId = null,
  readOnly = false,
  backLabel,
  tourHref,
  restoreVersion,
  shareToken,
}: {
  initialScene: Scene;
  title: string;
  backHref: string;
  save?: (scene: Scene) => Promise<SaveOutcome>;
  /** Set for shopper designs: enables the cart and share actions. */
  designId?: string | null;
  /** Shared links: view and measure only. */
  readOnly?: boolean;
  backLabel?: string;
  /** "Start tour" opens this (the design's or the shared link's tour). */
  tourHref?: string;
  /** Owner's designs: restores a snapshot from the history (then the design reloads). */
  restoreVersion?: (versionId: string) => Promise<boolean>;
  /** Shared view: lets a visitor copy the design into their own homes. */
  shareToken?: string;
}) {
  const t = useTranslations("planner");
  const router = useRouter();
  const { tool, unit, canUndo, canRedo, version, wallThickness, view, selection, fitsArea } =
    usePlanner();
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [loaded, setLoaded] = useState(false);
  const [tab, setTab] = useState<Tab>("plan");
  const [copying, setCopying] = useState(false);
  const saving = useRef(false);
  const pending = useRef(false);
  const savedVersion = useRef(0);
  useSceneVariants();

  useEffect(() => {
    planner.load(initialScene, { readOnly });
    savedVersion.current = 0;
    setLoaded(true);
  }, [initialScene, readOnly]);

  // Selecting an item shows its properties on the plan tab.
  useEffect(() => {
    if (selection?.kind === "item") setTab("plan");
  }, [selection]);
  // Drawing a "what fits here?" area shows its results on the plan tab.
  useEffect(() => {
    if (fitsArea) setTab("plan");
  }, [fitsArea]);

  /** Saves now if needed (used before reading the design back, e.g. "add to cart"). */
  const flushNow = useCallback(async (): Promise<boolean> => {
    if (!save) return true;
    while (saving.current) await new Promise((r) => setTimeout(r, 50));
    const current = usePlanner.getState().version;
    if (savedVersion.current === current) return true;
    saving.current = true;
    const outcome = await save(usePlanner.getState().scene).catch((): SaveOutcome => ({
      ok: false,
      conflict: false,
    }));
    saving.current = false;
    if (outcome.ok) savedVersion.current = current;
    return outcome.ok;
  }, [save]);

  // Debounced autosave. While a save is in flight, further edits queue exactly one more save.
  useEffect(() => {
    if (!save || readOnly || !loaded || version === 0 || saveState === "conflict") return;
    setSaveState("unsaved");
    const handle = setTimeout(async function flush() {
      if (saving.current) {
        pending.current = true;
        return;
      }
      saving.current = true;
      setSaveState("saving");
      const savingVersion = usePlanner.getState().version;
      const outcome = await save(usePlanner.getState().scene).catch((): SaveOutcome => ({
        ok: false,
        conflict: false,
      }));
      saving.current = false;
      if (!outcome.ok) {
        setSaveState(outcome.conflict ? "conflict" : "error");
        return;
      }
      savedVersion.current = savingVersion;
      if (pending.current || savedVersion.current !== usePlanner.getState().version) {
        pending.current = false;
        void flush();
      } else setSaveState("saved");
    }, 800);
    return () => clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run on every scene change only
  }, [version, loaded]);

  // Warn before leaving with unsaved changes.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (saveState === "unsaved" || saveState === "saving") e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [saveState]);

  // Keyboard shortcuts (ignored while typing in a field).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest("input, textarea, select")) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) planner.redo();
        else planner.undo();
        return;
      }
      if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        planner.redo();
        return;
      }
      if (mod) return;
      if (usePlanner.getState().readOnly) {
        if (e.key.toLowerCase() === "m") planner.setTool("measure");
        if (e.key.toLowerCase() === "v" || e.key === "Escape") planner.setTool("select");
        return;
      }
      const sel = usePlanner.getState().selection;
      // R / Shift+R rotate the selected item by 15°.
      if (sel?.kind === "item" && e.key.toLowerCase() === "r") {
        const item = usePlanner.getState().scene.floors[0]!.items.find((i) => i.id === sel.id);
        if (item)
          planner.dispatch({
            type: "rotateItem",
            id: item.id,
            rotY: item.rotY + (e.shiftKey ? -15 : 15),
          });
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        if (sel?.kind === "wall") planner.dispatch({ type: "deleteWall", id: sel.id });
        if (sel?.kind === "opening") planner.dispatch({ type: "deleteOpening", id: sel.id });
        if (sel?.kind === "item") planner.dispatch({ type: "deleteItem", id: sel.id });
        return;
      }
      if (e.key === "Escape") {
        planner.select(null);
        return;
      }
      const shortcut = TOOLS.find((x) => x.key === e.key.toLowerCase());
      if (shortcut && !(usePlanner.getState().tool === "wall" && /^[0-9]$/.test(e.key)))
        planner.setTool(shortcut.tool);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function changeThickness(e: FormEvent<HTMLSelectElement>) {
    planner.setWallThickness(Number(e.currentTarget.value));
  }

  if (!loaded) return <div className="h-full animate-pulse bg-muted" />;
  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <Link href={backHref} className="text-sm text-primary hover:underline">
          {backLabel ?? t("back")}
        </Link>
        <h1 className="me-auto truncate font-semibold" data-testid="editor-title">
          {title}
        </h1>
        {designId && !readOnly && restoreVersion ? (
          <>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setTab("history")}
              aria-pressed={tab === "history"}
              data-testid="open-history"
            >
              <History aria-hidden className="size-4" />
              {t("history.button")}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={copying}
              onClick={async () => {
                setCopying(true);
                await flushNow();
                const { data } = await api.POST("/v1/designs/{id}/duplicate", {
                  params: { path: { id: designId } },
                });
                setCopying(false);
                if (data) router.push(`/planner/${data.id}`);
              }}
              data-testid="duplicate-design"
            >
              <Copy aria-hidden className="size-4" />
              {t("duplicate")}
            </Button>
          </>
        ) : null}
        {shareToken ? (
          <Button
            variant="outline"
            size="sm"
            disabled={copying}
            onClick={async () => {
              setCopying(true);
              const { data, response } = await api.POST("/v1/shared/{token}/copy", {
                params: { path: { token: shareToken } },
              });
              setCopying(false);
              if (data) router.push(`/planner/${data.designs[0]!.id}`);
              else if (response.status === 401)
                router.push(`/sign-in?next=${encodeURIComponent(`/s/${shareToken}`)}`);
            }}
            data-testid="copy-shared"
          >
            <Copy aria-hidden className="size-4" />
            {t("copyShared")}
          </Button>
        ) : null}
        {tourHref ? (
          <Button
            variant="outline"
            size="sm"
            onClick={async () => {
              // The tour shows the saved design: save pending edits first.
              await flushNow();
              const room = selection?.kind === "room" ? `?room=${selection.id}` : "";
              router.push(`${tourHref}${room}`);
            }}
            data-testid="start-tour"
          >
            <Footprints aria-hidden className="size-4" />
            {t("startTour")}
          </Button>
        ) : null}
        {designId && !readOnly ? (
          <Link
            href={`/planner/${designId}/ai${selection?.kind === "room" ? `?room=${selection.id}` : ""}`}
            className="inline-flex h-9 items-center gap-1 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            data-testid="design-with-ai"
          >
            <Sparkles aria-hidden className="size-4" />
            {t("ai.button")}
          </Link>
        ) : null}
        <div role="group" aria-label={t("viewMode")} className="flex gap-1">
          {VIEWS.map((v) => (
            <Button
              key={v}
              size="sm"
              variant={view === v ? "default" : "outline"}
              aria-pressed={view === v}
              onClick={() => planner.setView(v)}
              data-testid={`view-${v}`}
            >
              {v === "3d" ? <Box aria-hidden className="size-4" /> : null}
              {t(`views.${v}`)}
            </Button>
          ))}
        </div>
        <div role="toolbar" aria-label={t("tools")} className="flex gap-1">
          {TOOLS.filter((x) => !readOnly || x.tool === "select" || x.tool === "measure").map(
            ({ tool: tl, key, icon }) => (
              <Button
                key={tl}
                size="sm"
                variant={tool === tl ? "default" : "outline"}
                aria-pressed={tool === tl}
                onClick={() => planner.setTool(tl)}
                title={`${t(`toolNames.${tl}`)} (${key.toUpperCase()})`}
                data-testid={`tool-${tl}`}
              >
                {icon}
                <span className="hidden lg:inline">{t(`toolNames.${tl}`)}</span>
              </Button>
            ),
          )}
        </div>
        <div className={readOnly ? "hidden" : "flex gap-1"}>
          <Button
            size="icon"
            variant="outline"
            onClick={planner.undo}
            disabled={!canUndo}
            aria-label={t("undo")}
            data-testid="undo"
          >
            <Undo2 aria-hidden className="size-4" />
          </Button>
          <Button
            size="icon"
            variant="outline"
            onClick={planner.redo}
            disabled={!canRedo}
            aria-label={t("redo")}
            data-testid="redo"
          >
            <Redo2 aria-hidden className="size-4" />
          </Button>
        </div>
        <Select
          aria-label={t("units")}
          value={unit}
          onChange={(e) => planner.setUnit(e.target.value === "in" ? "in" : "cm")}
          className="h-9 w-20"
        >
          <option value="cm">cm</option>
          <option value="in">in</option>
        </Select>
        <span
          hidden={readOnly || !save}
          className={`text-xs ${saveState === "error" || saveState === "conflict" ? "text-red-700" : "text-muted-foreground"}`}
          data-testid="save-status"
          data-state={saveState}
          aria-live="polite"
        >
          {t(`save.${saveState}`)}
        </span>
      </div>
      {saveState === "conflict" ? (
        <Alert variant="warning" className="m-2">
          {t("conflict")}{" "}
          <button
            type="button"
            className="font-medium underline"
            onClick={() => window.location.reload()}
          >
            {t("reload")}
          </button>
        </Alert>
      ) : null}
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div className="flex min-h-[50vh] flex-1 flex-col lg:flex-row">
          <div
            className={`relative min-h-[40vh] flex-1 ${view === "3d" ? "hidden" : ""}`}
            data-testid="view-2d-pane"
          >
            {view !== "3d" ? <PlanCanvas /> : null}
            {tool === "wall" || tool === "room" ? (
              <div className="pointer-events-auto absolute start-3 top-3 flex items-center gap-2 rounded-md border border-border bg-background px-2 py-1 text-xs shadow">
                <label htmlFor="wall-thickness-default">{t("newWallThickness")}</label>
                <select
                  id="wall-thickness-default"
                  value={wallThickness}
                  onChange={changeThickness}
                  className="rounded border border-border px-1 py-0.5"
                >
                  {[100, 150, 200, 250].map((mm) => (
                    <option key={mm} value={mm}>
                      {mm / 10} cm
                    </option>
                  ))}
                </select>
                <span className="text-muted-foreground">{t(`hints.${tool}`)}</span>
              </div>
            ) : (
              <p className="pointer-events-none absolute start-3 top-3 rounded bg-background/80 px-2 py-1 text-xs text-muted-foreground">
                {t(`hints.${tool}`)}
              </p>
            )}
          </div>
          {view !== "2d" ? (
            <div
              className="relative min-h-[40vh] flex-1 border-border lg:border-s"
              data-testid="view-3d-pane"
            >
              <Plan3D />
            </div>
          ) : null}
        </div>
        <aside className="flex w-full flex-col border-t border-border md:w-80 md:border-s md:border-t-0">
          <div role="tablist" aria-label={t("panels")} className="flex border-b border-border">
            {(readOnly
              ? (["plan", "summary"] as Tab[])
              : designId
                ? (["plan", "products", "mine", "assistant", "summary"] as Tab[])
                : (["plan", "products", "mine", "summary"] as Tab[])
            ).map((x) => (
              <button
                key={x}
                type="button"
                role="tab"
                aria-selected={tab === x}
                onClick={() => setTab(x)}
                className={`flex-1 px-1.5 py-2 text-sm ${tab === x ? "border-b-2 border-primary font-medium" : "text-muted-foreground"}`}
                data-testid={`tab-${x}`}
              >
                {t(`tabs.${x}`)}
              </button>
            ))}
          </div>
          <div className="grid content-start gap-6 overflow-y-auto p-4" role="tabpanel">
            {tab === "plan" ? (
              <>
                {designId && fitsArea ? (
                  <FitsHerePanel designId={designId} flush={flushNow} />
                ) : null}
                <Properties />
                <FloorPanel />
              </>
            ) : tab === "products" ? (
              <ProductPanel />
            ) : tab === "mine" ? (
              <OwnItemsPanel />
            ) : tab === "history" && designId && restoreVersion ? (
              <HistoryPanel
                designId={designId}
                flush={flushNow}
                restore={async (versionId) => {
                  await flushNow();
                  return restoreVersion(versionId);
                }}
                onClose={() => setTab("plan")}
              />
            ) : tab === "assistant" && designId ? (
              <AssistantPanel designId={designId} flush={flushNow} />
            ) : (
              <DesignSummary designId={designId} flush={flushNow} />
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
