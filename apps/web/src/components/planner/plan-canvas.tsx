"use client";

import {
  checkFit,
  distancesToWalls,
  doorSwingArc,
  itemFootprint,
  formatAreaM2,
  formatLength,
  placeOpening,
  pointAlongWall,
  pointInPolygon,
  polygonAreaMm2,
  polygonCentroid,
  projectOntoWall,
  roundPoint,
  snapAngle,
  snapToGrid,
  snapToPoints,
  wallLength,
  wallOutline,
} from "@homecraft/geometry";
import type { Floor, Opening, Wall } from "@homecraft/scene-schema";
import type Konva from "konva";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Circle, Group, Layer, Line, Rect, Stage, Text } from "react-konva";
import {
  OWN_ITEM_MIME,
  VARIANT_MIME,
  addCustomAt,
  addVariantAt,
  parseOwnItem,
} from "@/planner/actions";
import { itemTitle, sizeOf, useCatalog } from "@/planner/catalog";
import { type Pt, vertices } from "@/planner/commands";
import { fitItems, placeItem } from "@/planner/placement";
import { planner, usePlanner } from "@/planner/store";
import { fromDisplay } from "@/planner/units";

interface View {
  scale: number; // px per mm
  x: number; // px offset of world origin
  y: number;
}

const DOOR = { width: 900, height: 2100 };
const WINDOW = { width: 1200, height: 1200, sillHeight: 900 };
const COLORS = {
  wall: "#3f3a36",
  wallSelected: "#1f5e4b",
  room: "#f3efe7",
  roomSelected: "#dbeee6",
  grid: "#ece8e1",
  gridMajor: "#ddd7cd",
  accent: "#1f5e4b",
  opening: "#ffffff",
  dim: "#6b645d",
};

function distToSegment(p: Pt, a: readonly [number, number], b: readonly [number, number]): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const len2 = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / len2));
  return Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dz * t));
}

function openingEnds(wall: Wall, o: Opening): [Pt, Pt] {
  return [pointAlongWall(wall, o.offset), pointAlongWall(wall, o.offset + o.width)];
}

function arcPoints(
  cx: number,
  cz: number,
  r: number,
  from: number,
  to: number,
  steps = 16,
): number[] {
  const pts: number[] = [cx, cz];
  for (let i = 0; i <= steps; i++) {
    const t = from + ((to - from) * i) / steps;
    pts.push(cx + Math.cos(t) * r, cz + Math.sin(t) * r);
  }
  pts.push(cx, cz);
  return pts;
}

/** Keeps text readable: rotation in degrees for a segment, never upside down. */
function uprightAngle(a: readonly [number, number], b: readonly [number, number]): number {
  let deg = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
  if (deg > 90) deg -= 180;
  if (deg < -90) deg += 180;
  return deg;
}

function sceneBounds(
  floor: Floor | undefined,
): { minX: number; minZ: number; maxX: number; maxZ: number } | null {
  if (!floor || floor.walls.length === 0) return null;
  const xs = floor.walls.flatMap((w) => [w.a[0], w.b[0]]);
  const zs = floor.walls.flatMap((w) => [w.a[1], w.b[1]]);
  return {
    minX: Math.min(...xs),
    minZ: Math.min(...zs),
    maxX: Math.max(...xs),
    maxZ: Math.max(...zs),
  };
}

export function PlanCanvas() {
  const t = useTranslations("planner");
  const locale = useLocale();
  const {
    scene: current,
    tool,
    selection,
    unit,
    wallThickness,
    readOnly: storeReadOnly,
    preview,
    fitsArea,
  } = usePlanner();
  // While a proposed change is previewed, show it (read-only) with the changed items in green.
  const scene = preview?.scene ?? current;
  const readOnly = storeReadOnly || !!preview;
  const changed = useMemo(() => new Set(preview?.changed ?? []), [preview]);
  const variants = useCatalog((s) => s.variants);
  const sizes = useMemo(() => sizeOf(variants), [variants]);
  const floor = scene.floors[0];
  const containerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 800, height: 600 });
  const [view, setView] = useState<View>({ scale: 0.08, x: 120, y: 120 });
  const fittedRef = useRef(false);

  // Interaction state
  const [pointer, setPointer] = useState<Pt | null>(null);
  const [chain, setChain] = useState<Pt[]>([]);
  const [roomStart, setRoomStart] = useState<Pt | null>(null);
  const [dragVertex, setDragVertex] = useState<{ from: Pt; to: Pt } | null>(null);
  const panRef = useRef<{ sx: number; sy: number; ox: number; oy: number } | null>(null);
  const [typed, setTyped] = useState("");
  const typedRef = useRef<HTMLInputElement>(null);
  const [dragItem, setDragItem] = useState<{
    id: string;
    offset: Pt;
    pos: [number, number, number];
    rotY: number;
    wallId: string | null;
  } | null>(null);
  const [measure, setMeasure] = useState<Pt[]>([]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      if (entry) setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fit = useCallback(() => {
    const b = sceneBounds(floor);
    if (!b) {
      setView({ scale: 0.08, x: size.width / 2 - 2000 * 0.08, y: size.height / 2 - 1500 * 0.08 });
      return;
    }
    const w = Math.max(b.maxX - b.minX, 1000);
    const h = Math.max(b.maxZ - b.minZ, 1000);
    const scale = Math.min((size.width - 120) / w, (size.height - 120) / h, 0.4);
    setView({
      scale,
      x: size.width / 2 - ((b.minX + b.maxX) / 2) * scale,
      y: size.height / 2 - ((b.minZ + b.maxZ) / 2) * scale,
    });
  }, [floor, size.width, size.height]);

  // Fit the plan once the canvas has its real size.
  useEffect(() => {
    if (!fittedRef.current && size.width > 0 && size.width !== 800) {
      fittedRef.current = true;
      fit();
    }
  }, [size.width, fit]);

  // Reset transient state when the tool changes.
  useEffect(() => {
    setChain([]);
    setRoomStart(null);
    setTyped("");
    setMeasure([]);
  }, [tool]);

  // Items as drawn (with the dragged item at its preview position) and their fit warnings.
  const shownItems = useMemo(
    () =>
      (floor?.items ?? []).map((i) =>
        dragItem && dragItem.id === i.id ? { ...i, pos: dragItem.pos, rotY: dragItem.rotY } : i,
      ),
    [floor, dragItem],
  );
  const warned = useMemo(() => {
    if (!floor) return new Set<string>();
    return new Set(
      checkFit({ ...floor, items: shownItems } as typeof floor, fitItems(shownItems, sizes)).map(
        (w) => w.itemId,
      ),
    );
  }, [floor, shownItems, sizes]);

  const toWorld = useCallback(
    (px: number, py: number): Pt => [(px - view.x) / view.scale, (py - view.y) / view.scale],
    [view],
  );

  const verts = useMemo(() => (floor ? vertices(floor) : []), [floor]);

  /** Snaps a raw world point: existing corners first, then angle (from `anchor`) and 10 mm steps. */
  const snap = useCallback(
    (raw: Pt, anchor: Pt | null, free: boolean): Pt => {
      const candidates = [...verts, ...chain];
      const hit = snapToPoints(raw, candidates, 12 / view.scale);
      if (hit) return hit;
      if (anchor && !free) {
        const angled = snapAngle(anchor, raw);
        const len = Math.round(Math.hypot(angled[0] - anchor[0], angled[1] - anchor[1]) / 10) * 10;
        const dir = Math.atan2(angled[1] - anchor[1], angled[0] - anchor[0]);
        return roundPoint([anchor[0] + Math.cos(dir) * len, anchor[1] + Math.sin(dir) * len]);
      }
      return roundPoint(snapToGrid(raw, 10));
    },
    [verts, chain, view.scale],
  );

  const nearestWall = useCallback(
    (p: Pt, maxDist: number): Wall | null => {
      let best: Wall | null = null;
      let bestD = maxDist;
      for (const w of floor?.walls ?? []) {
        const d = distToSegment(p, w.a, w.b);
        if (d <= bestD) {
          best = w;
          bestD = d;
        }
      }
      return best;
    },
    [floor],
  );

  /** Topmost item under the point (rugs last, so furniture on a rug wins). */
  const itemAt = useCallback(
    (p: Pt) => {
      const candidates = [...shownItems].reverse().filter((i) => {
        const s = sizes(i);
        return (
          s &&
          pointInPolygon(
            p,
            itemFootprint({ pos: i.pos, rotY: i.rotY, widthMm: s.widthMm, depthMm: s.depthMm }),
          )
        );
      });
      return candidates.find((i) => (sizes(i)?.heightMm ?? 0) > 30) ?? candidates[0] ?? null;
    },
    [shownItems, sizes],
  );

  /** Snap targets for measuring: item footprint corners, wall corners and wall face corners. */
  const measureTargets = useMemo(() => {
    const pts: Pt[] = [...verts];
    for (const i of shownItems) {
      const s = sizes(i);
      if (s)
        pts.push(
          ...itemFootprint({ pos: i.pos, rotY: i.rotY, widthMm: s.widthMm, depthMm: s.depthMm }),
        );
    }
    for (const w of floor?.walls ?? []) pts.push(...wallOutline(w));
    return pts;
  }, [verts, shownItems, sizes, floor]);

  const hitTest = useCallback(
    (p: Pt): typeof selection => {
      if (!floor) return null;
      const tol = 8 / view.scale;
      const item = itemAt(p);
      if (item) return { kind: "item", id: item.id };
      for (const o of floor.openings) {
        const wall = floor.walls.find((w) => w.id === o.wallId);
        if (!wall) continue;
        const [a, b] = openingEnds(wall, o);
        if (distToSegment(p, a, b) <= Math.max(wall.thickness / 2, tol))
          return { kind: "opening", id: o.id };
      }
      const wall = nearestWall(p, Math.max(tol, 100));
      if (wall && distToSegment(p, wall.a, wall.b) <= Math.max(wall.thickness / 2, tol))
        return { kind: "wall", id: wall.id };
      const room = [...floor.rooms].reverse().find((r) => pointInPolygon(p, r.polygon));
      return room ? { kind: "room", id: room.id } : null;
    },
    [floor, nearestWall, view.scale, itemAt],
  );

  const openingPreview = useMemo(() => {
    if ((tool !== "door" && tool !== "window") || !pointer) return null;
    const wall = nearestWall(pointer, 400);
    if (!wall) return null;
    const spec = tool === "door" ? DOOR : WINDOW;
    const { offset } = projectOntoWall(wall, pointer);
    const placed = placeOpening(wall, offset, spec.width);
    return placed === null ? null : { wall, offset: placed, width: spec.width, centre: offset };
  }, [tool, pointer, nearestWall]);

  // ---- commit helpers ----------------------------------------------------

  const commitChainSegment = useCallback(
    (end: Pt) => {
      const start = chain[chain.length - 1];
      if (!start) {
        setChain([end]);
        return;
      }
      if (Math.hypot(end[0] - start[0], end[1] - start[1]) < 100) return;
      planner.dispatch({
        type: "addWalls",
        points: [start, end],
        closed: false,
        thickness: wallThickness,
      });
      // Clicking the first corner again closes the room and ends the chain.
      const first = chain[0]!;
      if (chain.length > 1 && end[0] === first[0] && end[1] === first[1]) setChain([]);
      else setChain([...chain, end]);
      setTyped("");
    },
    [chain, wallThickness],
  );

  const commitTypedLength = useCallback(() => {
    const start = chain[chain.length - 1];
    const mm = fromDisplay(typed, unit);
    if (!start || !mm || !pointer) return;
    const dir = Math.atan2(pointer[1] - start[1], pointer[0] - start[0]);
    commitChainSegment(roundPoint([start[0] + Math.cos(dir) * mm, start[1] + Math.sin(dir) * mm]));
  }, [chain, typed, unit, pointer, commitChainSegment]);

  // ---- pointer handlers ----------------------------------------------------

  const worldFromEvent = (e: Konva.KonvaEventObject<PointerEvent | WheelEvent>): Pt | null => {
    const pos = e.target.getStage()?.getPointerPosition();
    return pos ? toWorld(pos.x, pos.y) : null;
  };

  const onPointerDown = (e: Konva.KonvaEventObject<PointerEvent>) => {
    const raw = worldFromEvent(e);
    if (!raw) return;
    const evt = e.evt;
    if (
      evt.button === 1 ||
      (tool === "select" && evt.button === 0 && !hitTest(raw) && (readOnly || !nearVertex(raw)))
    ) {
      panRef.current = { sx: evt.clientX, sy: evt.clientY, ox: view.x, oy: view.y };
      if (tool === "select") planner.select(null);
      return;
    }
    if (evt.button !== 0) return;
    switch (tool) {
      case "select": {
        const hit = hitTest(raw);
        if (hit?.kind === "item") {
          planner.select(hit);
          const item = floor?.items.find((i) => i.id === hit.id);
          if (item && !item.locked && !readOnly) {
            setDragItem({
              id: item.id,
              offset: [item.pos[0] - raw[0], item.pos[2] - raw[1]],
              pos: [...item.pos] as [number, number, number],
              rotY: item.rotY,
              wallId: item.wallId ?? null,
            });
          }
          return;
        }
        const v = readOnly ? null : nearVertex(raw);
        if (v) {
          setDragVertex({ from: v, to: v });
          return;
        }
        planner.select(hit);
        return;
      }
      case "measure": {
        const p = snapToPoints(raw, measureTargets, 12 / view.scale) ?? roundPoint(raw);
        setMeasure((m) => (m.length >= 2 ? [p] : [...m, p]));
        return;
      }
      case "wall":
        commitChainSegment(snap(raw, chain[chain.length - 1] ?? null, evt.shiftKey));
        return;
      case "room":
        setRoomStart(snap(raw, null, true));
        return;
      case "fits":
        // "Find what fits": drag a free area; suggestions appear in the side panel.
        setRoomStart(roundPoint(raw));
        return;
      case "door":
      case "window":
        if (openingPreview) {
          const spec = tool === "door" ? DOOR : WINDOW;
          planner.dispatch({
            type: "addOpening",
            wallId: openingPreview.wall.id,
            kind: tool,
            centreOffset: openingPreview.centre,
            ...spec,
          });
        }
        return;
    }
  };

  function nearVertex(p: Pt): Pt | null {
    return snapToPoints(p, verts, 10 / view.scale);
  }

  const onPointerMove = (e: Konva.KonvaEventObject<PointerEvent>) => {
    const pan = panRef.current;
    if (pan) {
      setView((v) => ({
        ...v,
        x: pan.ox + e.evt.clientX - pan.sx,
        y: pan.oy + e.evt.clientY - pan.sy,
      }));
      return;
    }
    const raw = worldFromEvent(e);
    if (!raw) return;
    if (dragVertex) {
      setDragVertex({ ...dragVertex, to: snap(raw, null, true) });
      return;
    }
    if (dragItem) {
      const item = floor?.items.find((i) => i.id === dragItem.id);
      const size = item ? sizes(item) : undefined;
      if (item && size && floor) {
        const centre: Pt = [raw[0] + dragItem.offset[0], raw[1] + dragItem.offset[1]];
        const placed = placeItem(size, centre, floor, sizes, {
          currentRotY: item.rotY,
          ignoreId: item.id,
          snap: !e.evt.altKey,
        });
        setDragItem({ ...dragItem, pos: placed.pos, rotY: placed.rotY, wallId: placed.wallId });
      }
      return;
    }
    if (tool === "wall") setPointer(snap(raw, chain[chain.length - 1] ?? null, e.evt.shiftKey));
    else if (tool === "room") setPointer(snap(raw, null, true));
    else setPointer(raw);
  };

  const onPointerUp = () => {
    panRef.current = null;
    if (dragItem) {
      planner.dispatch({
        type: "moveItem",
        id: dragItem.id,
        pos: dragItem.pos,
        rotY: dragItem.rotY,
        wallId: dragItem.wallId,
      });
      setDragItem(null);
    }
    if (dragVertex) {
      planner.dispatch({ type: "moveVertex", from: dragVertex.from, to: dragVertex.to });
      setDragVertex(null);
    }
    if (tool === "fits" && roomStart && pointer) {
      const [x0, z0] = roomStart;
      const [x1, z1] = pointer;
      if (Math.abs(x1 - x0) >= 200 && Math.abs(z1 - z0) >= 200) {
        planner.setFitsArea({
          x0: Math.round(Math.min(x0, x1)),
          z0: Math.round(Math.min(z0, z1)),
          x1: Math.round(Math.max(x0, x1)),
          z1: Math.round(Math.max(z0, z1)),
        });
      }
      setRoomStart(null);
    }
    if (tool === "room" && roomStart && pointer) {
      const [x0, z0] = roomStart;
      const [x1, z1] = pointer;
      if (Math.abs(x1 - x0) >= 500 && Math.abs(z1 - z0) >= 500) {
        planner.dispatch({
          type: "addWalls",
          points: [
            [x0, z0],
            [x1, z0],
            [x1, z1],
            [x0, z1],
          ],
          closed: true,
          thickness: wallThickness,
        });
      }
      setRoomStart(null);
    }
  };

  const onWheel = (e: Konva.KonvaEventObject<WheelEvent>) => {
    e.evt.preventDefault();
    const pos = e.target.getStage()?.getPointerPosition();
    if (!pos) return;
    const factor = e.evt.deltaY > 0 ? 1 / 1.12 : 1.12;
    setView((v) => {
      const scale = Math.min(2, Math.max(0.01, v.scale * factor));
      const wx = (pos.x - v.x) / v.scale;
      const wy = (pos.y - v.y) / v.scale;
      return { scale, x: pos.x - wx * scale, y: pos.y - wy * scale };
    });
  };

  const zoomBy = (factor: number) =>
    setView((v) => {
      const scale = Math.min(2, Math.max(0.01, v.scale * factor));
      const cx = size.width / 2;
      const cy = size.height / 2;
      return {
        scale,
        x: cx - ((cx - v.x) / v.scale) * scale,
        y: cy - ((cy - v.y) / v.scale) * scale,
      };
    });

  // Keyboard while drawing walls (window-level: the canvas itself never needs focus):
  // digits start a typed length, Enter commits it, Escape ends the chain.
  useEffect(() => {
    if (tool !== "wall" || chain.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const inOtherField = target.closest("input, textarea, select") && target !== typedRef.current;
      if (inOtherField || e.metaKey || e.ctrlKey) return;
      if (e.key === "Escape") {
        setTyped("");
        setChain([]);
        return;
      }
      if (target === typedRef.current) return; // the input handles its own typing and Enter
      if (e.key === "Enter") {
        e.preventDefault();
        commitTypedLength();
      } else if (/^[0-9.,]$/.test(e.key)) {
        e.preventDefault();
        setTyped((v) => v + e.key);
        typedRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tool, chain.length, commitTypedLength]);

  // ---- rendering helpers -------------------------------------------------

  const px = (n: number) => n / view.scale; // screen px → world mm
  const grid = useMemo(() => {
    const x0 = -view.x / view.scale;
    const z0 = -view.y / view.scale;
    const x1 = x0 + size.width / view.scale;
    const z1 = z0 + size.height / view.scale;
    const major = unit === "in" ? 304.8 : 1000;
    const minor = unit === "in" ? 76.2 : 100;
    const step = minor * view.scale >= 8 ? minor : major;
    const lines: { points: number[]; major: boolean }[] = [];
    for (let x = Math.floor(x0 / step) * step; x <= x1; x += step) {
      lines.push({
        points: [x, z0, x, z1],
        major: Math.abs(x % major) < 1e-6 || Math.abs((x % major) - major) < 1e-6,
      });
    }
    for (let z = Math.floor(z0 / step) * step; z <= z1; z += step) {
      lines.push({
        points: [x0, z, x1, z],
        major: Math.abs(z % major) < 1e-6 || Math.abs((z % major) - major) < 1e-6,
      });
    }
    return lines;
  }, [view, size, unit]);

  const displayWalls = useMemo(() => {
    if (!floor) return [];
    if (!dragVertex) return floor.walls;
    const same = (p: readonly [number, number]) =>
      p[0] === dragVertex.from[0] && p[1] === dragVertex.from[1];
    return floor.walls.map((w) => ({
      ...w,
      a: same(w.a) ? dragVertex.to : w.a,
      b: same(w.b) ? dragVertex.to : w.b,
    }));
  }, [floor, dragVertex]);

  const lastPoint = chain[chain.length - 1];
  const previewLen =
    lastPoint && pointer ? Math.hypot(pointer[0] - lastPoint[0], pointer[1] - lastPoint[1]) : 0;

  if (!floor) return null;
  return (
    <div
      ref={containerRef}
      className="relative h-full w-full touch-none select-none bg-[#faf8f4] outline-none"
      data-testid="plan-canvas"
      data-scale={view.scale}
      data-ox={view.x}
      data-oy={view.y}
      tabIndex={0}
      role="application"
      onDragOver={(e) => {
        const types = e.dataTransfer.types;
        if (!readOnly && (types.includes(VARIANT_MIME) || types.includes(OWN_ITEM_MIME)))
          e.preventDefault();
      }}
      onDrop={(e) => {
        const variantId = e.dataTransfer.getData(VARIANT_MIME);
        const own = parseOwnItem(e.dataTransfer.getData(OWN_ITEM_MIME));
        const rect = containerRef.current?.getBoundingClientRect();
        if ((!variantId && !own) || !rect || readOnly) return;
        e.preventDefault();
        const at = toWorld(e.clientX - rect.left, e.clientY - rect.top);
        if (variantId) void addVariantAt(variantId, at);
        else if (own) addCustomAt(own, at);
      }}
      aria-label={t("canvasLabel")}
      style={{
        cursor: tool === "select" ? (panRef.current ? "grabbing" : "default") : "crosshair",
      }}
    >
      <Stage
        width={size.width}
        height={size.height}
        scaleX={view.scale}
        scaleY={view.scale}
        x={view.x}
        y={view.y}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => setPointer(null)}
        onDblClick={() => tool === "wall" && setChain([])}
        onWheel={onWheel}
      >
        <Layer listening={false}>
          {grid.map((g, i) => (
            <Line
              key={i}
              points={g.points}
              stroke={g.major ? COLORS.gridMajor : COLORS.grid}
              strokeWidth={1}
              strokeScaleEnabled={false}
            />
          ))}
        </Layer>
        <Layer listening={false}>
          {floor.rooms.map((r) => {
            const selected = selection?.kind === "room" && selection.id === r.id;
            const [cx, cz] = polygonCentroid(r.polygon);
            const label = r.name || t(`roomTypes.${r.type}`);
            return (
              <Group key={r.id}>
                <Line
                  points={r.polygon.flat()}
                  closed
                  fill={selected ? COLORS.roomSelected : COLORS.room}
                />
                <Text
                  x={cx - px(80)}
                  y={cz - px(14)}
                  width={px(160)}
                  align="center"
                  text={`${label}\n${formatAreaM2(polygonAreaMm2(r.polygon))}`}
                  fontSize={px(12)}
                  lineHeight={1.3}
                  fill="#3f3a36"
                />
              </Group>
            );
          })}
          {displayWalls.map((w) => {
            const selected = selection?.kind === "wall" && selection.id === w.id;
            return (
              <Line
                key={w.id}
                points={wallOutline(w).flat()}
                closed
                fill={selected ? COLORS.wallSelected : COLORS.wall}
              />
            );
          })}
          {floor.openings.map((o) => {
            const wall = displayWalls.find((w) => w.id === o.wallId);
            if (!wall) return null;
            const [a, b] = openingEnds(wall, o);
            const selected = selection?.kind === "opening" && selection.id === o.id;
            const arc = o.type === "door" ? doorSwingArc(wall, o) : null;
            const stroke = selected ? COLORS.accent : "#3f3a36";
            return (
              <Group key={o.id}>
                <Line
                  points={[a[0], a[1], b[0], b[1]]}
                  stroke={COLORS.opening}
                  strokeWidth={wall.thickness + 2}
                  lineCap="butt"
                />
                {o.type === "window" ? (
                  <>
                    <Line
                      points={[a[0], a[1], b[0], b[1]]}
                      stroke={stroke}
                      strokeWidth={wall.thickness}
                      opacity={0.15}
                    />
                    <Line
                      points={[a[0], a[1], b[0], b[1]]}
                      stroke={stroke}
                      strokeWidth={selected ? 3 : 1.5}
                      strokeScaleEnabled={false}
                    />
                  </>
                ) : arc ? (
                  <Line
                    points={arcPoints(
                      arc.hinge[0],
                      arc.hinge[1],
                      arc.radius,
                      arc.startAngle,
                      arc.endAngle,
                    )}
                    stroke={stroke}
                    strokeWidth={selected ? 2.5 : 1.2}
                    strokeScaleEnabled={false}
                    dash={[4 / view.scale, 3 / view.scale]}
                  />
                ) : (
                  <Line
                    points={[a[0], a[1], b[0], b[1]]}
                    stroke={stroke}
                    strokeWidth={selected ? 3 : 1.5}
                    strokeScaleEnabled={false}
                    dash={[6, 4]}
                  />
                )}
              </Group>
            );
          })}
          {[...shownItems]
            .sort((a, b) =>
              (sizes(a)?.heightMm ?? 0) <= 30
                ? -1
                : (sizes(b)?.heightMm ?? 0) <= 30
                  ? 1
                  : a.pos[1] - b.pos[1],
            )
            .map((item) => {
              const s = sizes(item);
              if (!s) return null;
              const fp = itemFootprint({
                pos: item.pos,
                rotY: item.rotY,
                widthMm: s.widthMm,
                depthMm: s.depthMm,
              });
              const selected = selection?.kind === "item" && selection.id === item.id;
              const warn = warned.has(item.id);
              const title = itemTitle(item, variants, locale);
              const isRug = s.heightMm <= 30;
              return (
                <Group key={item.id}>
                  <Line
                    points={fp.flat()}
                    closed
                    fill={
                      isRug
                        ? "rgba(185,170,150,0.35)"
                        : s.placement === "wall"
                          ? "#e8ddcf"
                          : "#ffffff"
                    }
                    opacity={s.placement === "ceiling" ? 0.5 : 1}
                    stroke={
                      changed.has(item.id)
                        ? "#16a34a"
                        : warn
                          ? "#c2410c"
                          : selected
                            ? COLORS.accent
                            : "#8a8178"
                    }
                    strokeWidth={warn || selected || changed.has(item.id) ? 2.5 : 1.2}
                    strokeScaleEnabled={false}
                    dash={s.placement === "ceiling" ? [6, 4] : undefined}
                  />
                  {/* Front edge marker (the side the item faces). */}
                  <Line
                    points={[fp[2]![0], fp[2]![1], fp[3]![0], fp[3]![1]]}
                    stroke={warn ? "#c2410c" : "#5c554e"}
                    strokeWidth={2.5}
                    strokeScaleEnabled={false}
                  />
                  {Math.min(s.widthMm, s.depthMm) * view.scale > 40 ? (
                    <Text
                      x={item.pos[0] - px(60)}
                      y={item.pos[2] - px(6)}
                      width={px(120)}
                      align="center"
                      text={title}
                      fontSize={px(10)}
                      fill="#5c554e"
                      ellipsis
                      wrap="none"
                    />
                  ) : null}
                </Group>
              );
            })}
          {displayWalls.map((w) => {
            const len = wallLength(w);
            if (len * view.scale < 40) return null;
            const mid: Pt = [(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2];
            const nx = -(w.b[1] - w.a[1]) / len;
            const nz = (w.b[0] - w.a[0]) / len;
            const off = w.thickness / 2 + px(10);
            return (
              <Text
                key={`dim-${w.id}`}
                x={mid[0] + nx * off}
                y={mid[1] + nz * off}
                offsetX={px(40)}
                offsetY={px(6)}
                width={px(80)}
                align="center"
                rotation={uprightAngle(w.a, w.b)}
                text={formatLength(Math.round(len), unit === "in" ? "ft-in" : "cm")}
                fontSize={px(11)}
                fill={COLORS.dim}
              />
            );
          })}
        </Layer>
        <Layer listening={false}>
          {tool === "select"
            ? verts.map((v) => (
                <Circle
                  key={`${v[0]},${v[1]}`}
                  x={v[0]}
                  y={v[1]}
                  radius={px(5)}
                  fill="#fff"
                  stroke={COLORS.accent}
                  strokeWidth={1.5}
                  strokeScaleEnabled={false}
                />
              ))
            : null}
          {dragVertex ? (
            <Circle x={dragVertex.to[0]} y={dragVertex.to[1]} radius={px(6)} fill={COLORS.accent} />
          ) : null}
          {tool === "wall" && lastPoint && pointer ? (
            <>
              <Line
                points={[lastPoint[0], lastPoint[1], pointer[0], pointer[1]]}
                stroke={COLORS.accent}
                strokeWidth={wallThickness}
                opacity={0.5}
              />
              <Text
                x={(lastPoint[0] + pointer[0]) / 2}
                y={(lastPoint[1] + pointer[1]) / 2 - px(22)}
                text={formatLength(Math.round(previewLen), unit === "in" ? "ft-in" : "cm")}
                fontSize={px(13)}
                fill={COLORS.accent}
                fontStyle="bold"
              />
            </>
          ) : null}
          {dragItem
            ? (() => {
                const item = floor.items.find((i) => i.id === dragItem.id);
                const s = item ? sizes(item) : undefined;
                if (!s) return null;
                return distancesToWalls(
                  {
                    pos: dragItem.pos,
                    rotY: dragItem.rotY,
                    widthMm: s.widthMm,
                    depthMm: s.depthMm,
                  },
                  floor.walls,
                  6000,
                ).map((d, i) => (
                  <Group key={`dist-${i}`}>
                    <Line
                      points={[d.from[0], d.from[1], d.to[0], d.to[1]]}
                      stroke={COLORS.accent}
                      strokeWidth={1}
                      strokeScaleEnabled={false}
                      dash={[4 / view.scale, 3 / view.scale]}
                    />
                    <Text
                      x={(d.from[0] + d.to[0]) / 2 + px(4)}
                      y={(d.from[1] + d.to[1]) / 2 - px(6)}
                      text={formatLength(d.distanceMm, unit === "in" ? "ft-in" : "cm")}
                      fontSize={px(11)}
                      fill={COLORS.accent}
                      fontStyle="bold"
                    />
                  </Group>
                ));
              })()
            : null}
          {measure.length > 0 ? (
            <>
              {measure.map((p, i) => (
                <Circle key={`m-${i}`} x={p[0]} y={p[1]} radius={px(4)} fill="#b45309" />
              ))}
              {measure.length === 2 ? (
                <>
                  <Line
                    points={measure.flat()}
                    stroke="#b45309"
                    strokeWidth={2}
                    strokeScaleEnabled={false}
                  />
                  <Text
                    x={(measure[0]![0] + measure[1]![0]) / 2 + px(6)}
                    y={(measure[0]![1] + measure[1]![1]) / 2 - px(18)}
                    text={formatLength(
                      Math.round(
                        Math.hypot(
                          measure[1]![0] - measure[0]![0],
                          measure[1]![1] - measure[0]![1],
                        ),
                      ),
                      unit === "in" ? "in" : "cm",
                    )}
                    fontSize={px(13)}
                    fill="#b45309"
                    fontStyle="bold"
                  />
                </>
              ) : null}
            </>
          ) : null}
          {chain.map((p, i) => (
            <Circle key={i} x={p[0]} y={p[1]} radius={px(4)} fill={COLORS.accent} />
          ))}
          {(tool === "wall" || tool === "room") && pointer ? (
            <Circle
              x={pointer[0]}
              y={pointer[1]}
              radius={px(4)}
              stroke={COLORS.accent}
              strokeWidth={1.5}
              strokeScaleEnabled={false}
            />
          ) : null}
          {tool === "fits" && (roomStart && pointer ? true : fitsArea) ? (
            <Rect
              x={roomStart && pointer ? Math.min(roomStart[0], pointer[0]) : fitsArea!.x0}
              y={roomStart && pointer ? Math.min(roomStart[1], pointer[1]) : fitsArea!.z0}
              width={
                roomStart && pointer
                  ? Math.abs(pointer[0] - roomStart[0])
                  : fitsArea!.x1 - fitsArea!.x0
              }
              height={
                roomStart && pointer
                  ? Math.abs(pointer[1] - roomStart[1])
                  : fitsArea!.z1 - fitsArea!.z0
              }
              fill="rgba(22,163,74,0.12)"
              stroke="#16a34a"
              strokeWidth={2}
              strokeScaleEnabled={false}
              dash={[8, 6]}
            />
          ) : null}
          {tool === "room" && roomStart && pointer ? (
            <>
              <Rect
                x={Math.min(roomStart[0], pointer[0])}
                y={Math.min(roomStart[1], pointer[1])}
                width={Math.abs(pointer[0] - roomStart[0])}
                height={Math.abs(pointer[1] - roomStart[1])}
                stroke={COLORS.accent}
                strokeWidth={wallThickness}
                opacity={0.5}
              />
              <Text
                x={Math.min(roomStart[0], pointer[0])}
                y={Math.min(roomStart[1], pointer[1]) - px(22)}
                text={`${formatLength(Math.abs(pointer[0] - roomStart[0]), "cm")} × ${formatLength(Math.abs(pointer[1] - roomStart[1]), "cm")}`}
                fontSize={px(13)}
                fill={COLORS.accent}
                fontStyle="bold"
              />
            </>
          ) : null}
          {openingPreview ? (
            <Line
              points={(() => {
                const a = pointAlongWall(openingPreview.wall, openingPreview.offset);
                const b = pointAlongWall(
                  openingPreview.wall,
                  openingPreview.offset + openingPreview.width,
                );
                return [a[0], a[1], b[0], b[1]];
              })()}
              stroke={COLORS.accent}
              strokeWidth={openingPreview.wall.thickness + 20}
              opacity={0.45}
            />
          ) : null}
        </Layer>
      </Stage>

      {tool === "measure" ? (
        <p
          className="absolute start-3 bottom-14 rounded-md border border-border bg-background px-2 py-1 text-sm shadow"
          data-testid="measure-2d"
          aria-live="polite"
        >
          {measure.length === 2
            ? formatLength(
                Math.round(
                  Math.hypot(measure[1]![0] - measure[0]![0], measure[1]![1] - measure[0]![1]),
                ),
                unit === "in" ? "in" : "cm",
              )
            : t("measureHint")}
        </p>
      ) : null}

      {/* Zoom controls */}
      <div className="absolute bottom-3 end-3 flex gap-1 rounded-md border border-border bg-background p-1 shadow">
        <button
          type="button"
          className="size-8 rounded hover:bg-muted"
          onClick={() => zoomBy(1.25)}
          aria-label={t("zoomIn")}
        >
          +
        </button>
        <button
          type="button"
          className="size-8 rounded hover:bg-muted"
          onClick={() => zoomBy(0.8)}
          aria-label={t("zoomOut")}
        >
          −
        </button>
        <button type="button" className="h-8 rounded px-2 text-xs hover:bg-muted" onClick={fit}>
          {t("fit")}
        </button>
      </div>

      {/* Typed length while drawing walls */}
      {tool === "wall" && chain.length > 0 ? (
        <form
          className="absolute bottom-3 start-3 flex items-center gap-2 rounded-md border border-border bg-background p-2 text-sm shadow"
          onSubmit={(e) => {
            e.preventDefault();
            commitTypedLength();
            typedRef.current?.blur();
          }}
        >
          <label htmlFor="typed-length">{t("typeLength", { unit })}</label>
          <input
            ref={typedRef}
            id="typed-length"
            data-testid="typed-length"
            inputMode="decimal"
            dir="ltr"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setTyped("");
                typedRef.current?.blur();
              }
            }}
            className="w-20 rounded border border-border px-2 py-1"
          />
          <span className="text-xs text-muted-foreground">{t("typeLengthHint")}</span>
        </form>
      ) : null}
    </div>
  );
}
