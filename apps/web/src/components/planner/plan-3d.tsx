"use client";

import { Detailed, Line, OrbitControls, useGLTF } from "@react-three/drei";
import { Canvas, type ThreeEvent, useFrame, useThree } from "@react-three/fiber";
import { formatLength, itemFootprint, mmToM, mToMm, wallLength } from "@homecraft/geometry";
import type { Floor, PlacedItem, Scene } from "@homecraft/scene-schema";
import { useTranslations } from "next-intl";
import { Component, type ReactNode, Suspense, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { API_URL } from "@/lib/api";
import {
  OWN_ITEM_MIME,
  VARIANT_MIME,
  addCustomAt,
  addVariantAt,
  parseOwnItem,
} from "@/planner/actions";
import { type PlannerVariant, sizeOf, useCatalog } from "@/planner/catalog";
import { floorColour, wallColour } from "@/planner/materials";
import { placeItem } from "@/planner/placement";
import { planner, usePlanner } from "@/planner/store";

type Vec3 = [number, number, number];

/** Wall pieces: a wall is split into boxes around its openings (no CSG needed). */
interface WallPiece {
  key: string;
  /** centre in metres */
  centre: Vec3;
  size: Vec3; // length, height, thickness (m)
  rotY: number;
  colour: string;
  wallId: string;
  /** bottom and top in mm (for the cutaway) */
  y0: number;
  y1: number;
}

/** Walls lower to this height when they stand between the camera and the plan (dollhouse view). */
const CUTAWAY_MM = 300;

function wallPieces(floor: Floor): WallPiece[] {
  const pieces: WallPiece[] = [];
  for (const w of floor.walls) {
    const len = wallLength(w);
    const height = w.height ?? floor.ceilingHeight;
    const dir = [(w.b[0] - w.a[0]) / len, (w.b[1] - w.a[1]) / len];
    const angle = -Math.atan2(w.b[1] - w.a[1], w.b[0] - w.a[0]);
    const colour = wallColour(w.material);
    const add = (from: number, to: number, y0: number, y1: number, k: string) => {
      if (to - from < 1 || y1 - y0 < 1) return;
      const mid = (from + to) / 2;
      pieces.push({
        key: `${w.id}-${k}`,
        centre: [
          mmToM(w.a[0] + dir[0]! * mid),
          mmToM((y0 + y1) / 2),
          mmToM(w.a[1] + dir[1]! * mid),
        ],
        size: [mmToM(to - from), mmToM(y1 - y0), mmToM(w.thickness)],
        rotY: angle,
        colour,
        wallId: w.id,
        y0,
        y1,
      });
    };
    const openings = floor.openings
      .filter((o) => o.wallId === w.id)
      .sort((a, b) => a.offset - b.offset);
    let cursor = 0;
    openings.forEach((o, i) => {
      add(cursor, o.offset, 0, height, `s${i}`);
      const sill = o.type === "window" ? (o.sillHeight ?? 0) : 0;
      add(o.offset, o.offset + o.width, 0, sill, `b${i}`); // below a window
      add(o.offset, o.offset + o.width, sill + o.height, height, `t${i}`); // lintel
      cursor = o.offset + o.width;
    });
    add(cursor, len, 0, height, "end");
  }
  return pieces;
}

/**
 * Wall meshes with a cutaway: a wall whose line separates the camera from the plan's centre is cut
 * down to CUTAWAY_MM so the rooms stay visible while orbiting. Re-evaluated as the camera moves.
 */
function Walls({
  floor,
  pieces,
  centre,
}: {
  floor: Floor;
  pieces: WallPiece[];
  centre: [number, number];
}) {
  const [cut, setCut] = useState("");
  const last = useRef("");
  useFrame(({ camera }) => {
    const cam: [number, number] = [mToMm(camera.position.x), mToMm(camera.position.z)];
    const ids: string[] = [];
    if (mToMm(camera.position.y) > CUTAWAY_MM)
      for (const w of floor.walls) {
        const side = (p: [number, number]) =>
          (w.b[0] - w.a[0]) * (p[1] - w.a[1]) - (w.b[1] - w.a[1]) * (p[0] - w.a[0]);
        if (side(cam) * side(centre) < 0) ids.push(w.id);
      }
    const key = ids.join(",");
    if (key !== last.current) {
      last.current = key;
      setCut(key);
    }
  });
  const cutSet = useMemo(() => new Set(cut ? cut.split(",") : []), [cut]);
  return (
    <>
      {pieces.map((p) => {
        const top = cutSet.has(p.wallId) ? Math.min(p.y1, CUTAWAY_MM) : p.y1;
        if (top - p.y0 < 1) return null;
        return (
          <mesh
            key={p.key}
            position={[p.centre[0], mmToM((p.y0 + top) / 2), p.centre[2]]}
            rotation={[0, p.rotY, 0]}
            castShadow
            receiveShadow
          >
            <boxGeometry args={[p.size[0], mmToM(top - p.y0), p.size[2]]} />
            <meshStandardMaterial color={p.colour} roughness={0.95} />
          </mesh>
        );
      })}
    </>
  );
}

function roomShape(polygon: readonly (readonly [number, number])[], flipZ: boolean): THREE.Shape {
  const shape = new THREE.Shape();
  polygon.forEach(([x, z], i) => {
    const px = mmToM(x);
    const py = flipZ ? -mmToM(z) : mmToM(z);
    if (i === 0) shape.moveTo(px, py);
    else shape.lineTo(px, py);
  });
  return shape;
}

function Room({
  polygon,
  material,
  ceiling,
}: {
  polygon: [number, number][];
  material?: string | undefined;
  ceiling: number;
}) {
  // Floor: shape in (x, −z), rotated −90° about X → faces +Y. Ceiling: (x, z) rotated +90° → faces −Y
  // (visible from below only, so orbiting from above looks into the room).
  const floorGeo = useMemo(() => new THREE.ShapeGeometry(roomShape(polygon, true)), [polygon]);
  const ceilGeo = useMemo(() => new THREE.ShapeGeometry(roomShape(polygon, false)), [polygon]);
  return (
    <>
      <mesh geometry={floorGeo} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <meshStandardMaterial color={floorColour(material)} roughness={0.85} />
      </mesh>
      <mesh geometry={ceilGeo} rotation={[Math.PI / 2, 0, 0]} position={[0, mmToM(ceiling), 0]}>
        <meshStandardMaterial color="#fbfaf7" side={THREE.FrontSide} />
      </mesh>
    </>
  );
}

function Model({ url }: { url: string }) {
  const { scene } = useGLTF(url);
  const clone = useMemo(() => scene.clone(true), [scene]);
  return <primitive object={clone} />;
}

function Box({ v, opacity = 1 }: { v: Renderable; opacity?: number }) {
  return (
    <mesh position={[0, mmToM(v.heightMm) / 2, 0]} castShadow>
      <boxGeometry args={[mmToM(v.widthMm), mmToM(v.heightMm), mmToM(v.depthMm)]} />
      <meshStandardMaterial
        color={v.colour ?? "#cfc8bd"}
        transparent={opacity < 1}
        opacity={opacity}
      />
    </mesh>
  );
}

/** What the 3D view needs to draw an item: its size, model (catalog items) and colour. */
interface Renderable {
  widthMm: number;
  depthMm: number;
  heightMm: number;
  modelUrls: string[];
  colour?: string | undefined;
}

/** Catalog items use their variant; the shopper's own items are boxes at their exact size. */
function renderable(item: PlacedItem, variants: Record<string, PlannerVariant>): Renderable | null {
  if (item.custom) {
    const c = item.custom;
    return {
      widthMm: c.widthMm,
      depthMm: c.depthMm,
      heightMm: c.heightMm,
      modelUrls: [],
      colour: c.colour ?? "#b9a88f",
    };
  }
  const v = item.variantId ? variants[item.variantId] : undefined;
  return v
    ? { widthMm: v.widthMm, depthMm: v.depthMm, heightMm: v.heightMm, modelUrls: v.modelUrls }
    : null;
}

class Fallback extends Component<
  { fallback: ReactNode; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/** Model with levels of detail (LOD0 near, LOD2 far); a box at the exact size until it loads. */
function ItemModel({ v }: { v: Renderable }) {
  const box = <Box v={v} />;
  if (v.modelUrls.length === 0) return box;
  const urls = v.modelUrls.map((u) => `${API_URL}${u}`);
  return (
    <Fallback fallback={box}>
      <Suspense fallback={<Box v={v} opacity={0.5} />}>
        {urls.length >= 3 ? (
          <Detailed distances={[0, 8, 18]}>
            <Model url={urls[0]!} />
            <Model url={urls[1]!} />
            <Model url={urls[2]!} />
          </Detailed>
        ) : (
          <Model url={urls[0]!} />
        )}
      </Suspense>
    </Fallback>
  );
}

function SelectionBox({ v, colour = "#1f5e4b" }: { v: Renderable; colour?: string }) {
  const geo = useMemo(
    () =>
      new THREE.EdgesGeometry(
        new THREE.BoxGeometry(
          mmToM(v.widthMm) + 0.02,
          mmToM(v.heightMm) + 0.02,
          mmToM(v.depthMm) + 0.02,
        ),
      ),
    [v.widthMm, v.heightMm, v.depthMm],
  );
  return (
    <lineSegments geometry={geo} position={[0, mmToM(v.heightMm) / 2, 0]}>
      <lineBasicMaterial color={colour} />
    </lineSegments>
  );
}

function Item({
  item,
  v,
  selected,
  changed = false,
  onDown,
}: {
  item: PlacedItem;
  v: Renderable;
  selected: boolean;
  changed?: boolean;
  onDown: (e: ThreeEvent<PointerEvent>, item: PlacedItem) => void;
}) {
  return (
    <group
      position={[mmToM(item.pos[0]), mmToM(item.pos[1]), mmToM(item.pos[2])]}
      rotation={[0, (item.rotY * Math.PI) / 180, 0]}
      onPointerDown={(e) => onDown(e, item)}
      userData={{ itemId: item.id }}
    >
      <ItemModel v={v} />
      {selected ? <SelectionBox v={v} /> : changed ? <SelectionBox v={v} colour="#16a34a" /> : null}
    </group>
  );
}

/** Exposes world→screen projection on the container (used by e2e tests) and an FPS probe. */
function Probes({ container, fps }: { container: HTMLDivElement | null; fps: boolean }) {
  const { camera, size } = useThree();
  const frames = useRef({ n: 0, t: performance.now() });
  useEffect(() => {
    if (!container) return;
    (container as HTMLDivElement & { __project?: unknown }).__project = (mm: Vec3) => {
      const v = new THREE.Vector3(mmToM(mm[0]), mmToM(mm[1]), mmToM(mm[2])).project(camera);
      return { x: ((v.x + 1) / 2) * size.width, y: ((1 - v.y) / 2) * size.height };
    };
  }, [camera, size, container]);
  useFrame(() => {
    if (!fps || !container) return;
    frames.current.n++;
    const now = performance.now();
    if (now - frames.current.t >= 1000) {
      container.dataset.fps = String(
        Math.round((frames.current.n * 1000) / (now - frames.current.t)),
      );
      frames.current = { n: 0, t: now };
    }
  });
  return null;
}

/**
 * The 3D view. By default it shows and edits the planner's scene; with `scene` it is a read-only
 * preview of that scene (e.g. comparing AI proposals side by side).
 */
export function Plan3D({
  scene: preview,
  focusRoomId,
}: { scene?: Scene; focusRoomId?: string } = {}) {
  const t = useTranslations("planner");
  const store = usePlanner();
  // A given scene (AI cards), else a pending preview (assistant diff), else the design.
  const scene = preview ?? store.preview?.scene ?? store.scene;
  const changedIds = new Set(preview ? [] : (store.preview?.changed ?? []));
  const selection = preview ? null : store.selection;
  const tool = preview ? "select" : store.tool;
  const readOnly = preview ? true : store.readOnly || !!store.preview;
  const unit = store.unit;
  const variants = useCatalog((s) => s.variants);
  const sizes = useMemo(() => sizeOf(variants), [variants]);
  const floor = scene.floors[0]!;
  const containerRef = useRef<HTMLDivElement>(null);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const controls = useRef<{ enabled: boolean } | null>(null);
  const [drag, setDrag] = useState<{
    id: string;
    offset: [number, number];
    pos: Vec3;
    rotY: number;
    wallId: string | null;
  } | null>(null);
  const [measure, setMeasure] = useState<Vec3[]>([]);
  const fps =
    typeof window !== "undefined" && new URLSearchParams(window.location.search).has("fps");

  useEffect(() => setContainer(containerRef.current), []);
  useEffect(() => setMeasure([]), [tool]);

  const pieces = useMemo(() => wallPieces(floor), [floor]);
  const bounds = useMemo(() => {
    // Frame one room when asked (e.g. an AI proposal), otherwise the whole floor.
    const room = focusRoomId ? floor.rooms.find((r) => r.id === focusRoomId) : undefined;
    const xs = room ? room.polygon.map((p) => p[0]) : floor.walls.flatMap((w) => [w.a[0], w.b[0]]);
    const zs = room ? room.polygon.map((p) => p[1]) : floor.walls.flatMap((w) => [w.a[1], w.b[1]]);
    if (!xs.length) return { cx: 2, cz: 1.5, size: 6 };
    const cx = mmToM((Math.min(...xs) + Math.max(...xs)) / 2);
    const cz = mmToM((Math.min(...zs) + Math.max(...zs)) / 2);
    return {
      cx,
      cz,
      size: Math.max(
        mmToM(Math.max(...xs) - Math.min(...xs)),
        mmToM(Math.max(...zs) - Math.min(...zs)),
        4,
      ),
    };
  }, [floor.walls, floor.rooms, focusRoomId]);

  /** Item bounding-box corners (mm) for snapping measurements. */
  const corners = useMemo(() => {
    const out: Vec3[] = [];
    for (const i of floor.items) {
      const s = sizes(i);
      if (!s) continue;
      for (const [x, z] of itemFootprint({
        pos: i.pos,
        rotY: i.rotY,
        widthMm: s.widthMm,
        depthMm: s.depthMm,
      })) {
        out.push([x, i.pos[1], z], [x, i.pos[1] + s.heightMm, z]);
      }
    }
    for (const w of floor.walls) out.push([w.a[0], 0, w.a[1]], [w.b[0], 0, w.b[1]]);
    return out;
  }, [floor, sizes]);

  const onItemDown = (e: ThreeEvent<PointerEvent>, item: PlacedItem) => {
    if (tool === "measure") return;
    e.stopPropagation();
    if (preview) return;
    planner.select({ kind: "item", id: item.id });
    if (readOnly || item.locked) return;
    const hit: [number, number] = [mToMm(e.point.x), mToMm(e.point.z)];
    setDrag({
      id: item.id,
      offset: [item.pos[0] - hit[0], item.pos[2] - hit[1]],
      pos: [...item.pos] as Vec3,
      rotY: item.rotY,
      wallId: item.wallId ?? null,
    });
    if (controls.current) controls.current.enabled = false;
  };

  const onGroundMove = (e: ThreeEvent<PointerEvent>) => {
    if (!drag) return;
    const item = floor.items.find((i) => i.id === drag.id);
    const size = item ? sizes(item) : undefined;
    if (!item || !size) return;
    const centre: [number, number] = [
      mToMm(e.point.x) + drag.offset[0],
      mToMm(e.point.z) + drag.offset[1],
    ];
    const placed = placeItem(size, centre, floor, sizes, {
      currentRotY: item.rotY,
      ignoreId: item.id,
    });
    setDrag({ ...drag, pos: placed.pos, rotY: placed.rotY, wallId: placed.wallId });
  };

  const endDrag = () => {
    if (drag)
      planner.dispatch({
        type: "moveItem",
        id: drag.id,
        pos: drag.pos,
        rotY: drag.rotY,
        wallId: drag.wallId,
      });
    setDrag(null);
    if (controls.current) controls.current.enabled = true;
  };

  const onMeasureClick = (e: ThreeEvent<MouseEvent>) => {
    if (tool !== "measure") return;
    e.stopPropagation();
    const raw: Vec3 = [mToMm(e.point.x), mToMm(e.point.y), mToMm(e.point.z)];
    let best: Vec3 = [Math.round(raw[0]), Math.round(raw[1]), Math.round(raw[2])];
    let bestD = 80; // snap radius in mm
    for (const c of corners) {
      const d = Math.hypot(c[0] - raw[0], c[1] - raw[1], c[2] - raw[2]);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    setMeasure((m) => (m.length >= 2 ? [best] : [...m, best]));
  };

  const measured =
    measure.length === 2
      ? Math.round(Math.hypot(...([0, 1, 2] as const).map((k) => measure[1]![k] - measure[0]![k])))
      : null;

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full bg-[#e9e6e0]"
      data-testid="plan-3d"
      onDragOver={(e) => {
        const types = e.dataTransfer.types;
        if (!readOnly && (types.includes(VARIANT_MIME) || types.includes(OWN_ITEM_MIME)))
          e.preventDefault();
      }}
      onDrop={(e) => {
        // Dropping onto the 3D view adds the item at the plan's default point (room centre).
        if (readOnly) return;
        const variantId = e.dataTransfer.getData(VARIANT_MIME);
        const own = parseOwnItem(e.dataTransfer.getData(OWN_ITEM_MIME));
        if (variantId) {
          e.preventDefault();
          void addVariantAt(variantId);
        } else if (own) {
          e.preventDefault();
          addCustomAt(own);
        }
      }}
    >
      <Canvas
        shadows
        dpr={[1, 1.75]}
        camera={{
          position: [
            bounds.cx + bounds.size * 0.6,
            bounds.size * 0.9,
            bounds.cz + bounds.size * 1.1,
          ],
          fov: 45,
          near: 0.05,
          far: 200,
        }}
        onPointerMissed={() => !preview && tool === "select" && planner.select(null)}
        aria-label={t("view3dLabel")}
      >
        <color attach="background" args={["#e9e6e0"]} />
        <hemisphereLight args={["#ffffff", "#c9c2b6", 0.8]} />
        <directionalLight
          position={[bounds.cx + 4, 8, bounds.cz + 6]}
          intensity={1.4}
          castShadow
          shadow-mapSize={[1024, 1024]}
        />
        <group onClick={onMeasureClick}>
          {floor.rooms.map((r) => (
            <Room
              key={r.id}
              polygon={r.polygon}
              material={r.floorMaterial}
              ceiling={floor.ceilingHeight}
            />
          ))}
          <Walls floor={floor} pieces={pieces} centre={[mToMm(bounds.cx), mToMm(bounds.cz)]} />
          {floor.items.map((item) => {
            const v = renderable(item, variants);
            if (!v) return null;
            const shown =
              drag && drag.id === item.id ? { ...item, pos: drag.pos, rotY: drag.rotY } : item;
            return (
              <Item
                key={item.id}
                item={shown}
                v={v}
                selected={selection?.kind === "item" && selection.id === item.id}
                changed={changedIds.has(item.id)}
                onDown={onItemDown}
              />
            );
          })}
        </group>
        {/* Invisible ground plane for dragging. */}
        <mesh
          rotation={[-Math.PI / 2, 0, 0]}
          position={[bounds.cx, 0.001, bounds.cz]}
          onPointerMove={onGroundMove}
          onPointerUp={endDrag}
          visible={false}
        >
          <planeGeometry args={[200, 200]} />
          <meshBasicMaterial />
        </mesh>
        {measure.length > 0 ? (
          <>
            {measure.map((p, i) => (
              <mesh key={i} position={[mmToM(p[0]), mmToM(p[1]), mmToM(p[2])]}>
                <sphereGeometry args={[0.03, 12, 12]} />
                <meshBasicMaterial color="#b45309" />
              </mesh>
            ))}
            {measure.length === 2 ? (
              <Line
                points={measure.map((p) => [mmToM(p[0]), mmToM(p[1]), mmToM(p[2])] as Vec3)}
                color="#b45309"
                lineWidth={3}
              />
            ) : null}
          </>
        ) : null}
        <OrbitControls
          ref={controls as never}
          makeDefault
          target={[bounds.cx, 0.6, bounds.cz]}
          maxPolarAngle={Math.PI / 2 - 0.05}
          minDistance={1}
          maxDistance={60}
        />
        <Probes container={container} fps={fps} />
      </Canvas>
      {tool === "measure" ? (
        <p
          className="absolute bottom-3 start-3 rounded-md border border-border bg-background px-2 py-1 text-sm shadow"
          data-testid="measure-3d"
          aria-live="polite"
        >
          {measured !== null
            ? formatLength(measured, unit === "in" ? "in" : "cm")
            : t("measureHint3d")}
        </p>
      ) : null}
      {fps ? (
        <span
          className="absolute end-3 top-3 rounded bg-background/80 px-2 text-xs"
          data-testid="fps"
        >
          FPS: {container?.dataset.fps ?? "…"}
        </span>
      ) : null}
    </div>
  );
}
