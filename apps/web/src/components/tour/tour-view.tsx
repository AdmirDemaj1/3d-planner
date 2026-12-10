"use client";

import { Alert, Badge, Button, Spinner } from "@homecraft/ui";
import {
  doorSwingArc,
  formatLength,
  mmToM,
  mToMm,
  pointAlongWall,
  pointInPolygon,
  polygonCentroid,
  wallDirection,
} from "@homecraft/geometry";
import type { Floor, Opening, PlacedItem, Scene, Wall } from "@homecraft/scene-schema";
import { Instance, Instances } from "@react-three/drei";
import { Canvas, type ThreeEvent, useFrame, useThree } from "@react-three/fiber";
import { Camera, Footprints, Map as MapIcon, Moon, Sun, Sunset, User, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import * as THREE from "three";
import { Link } from "@/i18n/navigation";
import { addToCart, loadCart } from "@/lib/cart";
import { formatPrice } from "@/lib/format";
import { type PlannerVariant, ensureVariants, sizeOf, useCatalog } from "@/planner/catalog";
import { wallPieces } from "@/planner/wall-pieces";
import {
  AVATAR_HEIGHT_M,
  DEFAULT_EYE_M,
  type TourInput,
  TourWorld,
  type Vec3,
  loadRapier,
  tourColliders,
} from "@/tour/physics";
import { ItemModel, type Renderable, Room, renderable } from "../planner/plan-3d";
import {
  Effects,
  QualityProbe,
  QualitySelect,
  StudioEnvironment,
  useQuality,
} from "../three/realism";

type Mode = "first" | "third";
type LightPreset = "day" | "evening" | "night";

/** Shared mutable input, read every frame (no React re-render per key press). */
interface InputState {
  keys: Set<string>;
  joy: [number, number];
  pitch: number;
}

const LIGHTS: Record<
  LightPreset,
  { sky: string; hemi: number; sun: number; sunColour: string; lamp: number; window: string }
> = {
  day: { sky: "#cfe3f3", hemi: 0.9, sun: 1.8, sunColour: "#fff6e8", lamp: 0, window: "#dbeefc" },
  evening: {
    sky: "#f0b88a",
    hemi: 0.35,
    sun: 0.6,
    sunColour: "#ffb070",
    lamp: 4,
    window: "#f6c49a",
  },
  night: { sky: "#0e1424", hemi: 0.05, sun: 0, sunColour: "#8090b0", lamp: 6, window: "#1b2438" },
};

// ---------------------------------------------------------------------------
// Scene pieces
// ---------------------------------------------------------------------------

/** Full-height walls (no dollhouse cutaway inside the home). */
function Walls({ floor }: { floor: Floor }) {
  const pieces = useMemo(() => wallPieces(floor), [floor]);
  return (
    <>
      {pieces.map((p) => (
        <mesh key={p.key} position={p.centre} rotation={[0, p.rotY, 0]} castShadow receiveShadow>
          <boxGeometry args={p.size} />
          <meshStandardMaterial color={p.colour} roughness={0.95} />
        </mesh>
      ))}
    </>
  );
}

/** Window glass: lit by the sky outside (the environment by time of day). */
function Windows({ floor, colour }: { floor: Floor; colour: string }) {
  const walls = new Map(floor.walls.map((w) => [w.id, w]));
  return (
    <>
      {floor.openings
        .filter((o) => o.type === "window")
        .flatMap((o) => {
          const w = walls.get(o.wallId);
          if (!w) return [];
          const mid = pointAlongWall(w, o.offset + o.width / 2);
          const [dx, dz] = wallDirection(w);
          const sill = o.sillHeight ?? 900;
          return [
            <mesh
              key={o.id}
              position={[mmToM(mid[0]), mmToM(sill + o.height / 2), mmToM(mid[1])]}
              rotation={[0, -Math.atan2(dz, dx), 0]}
            >
              <boxGeometry args={[mmToM(o.width), mmToM(o.height), 0.02]} />
              <meshStandardMaterial
                color={colour}
                emissive={colour}
                emissiveIntensity={0.6}
                transparent
                opacity={0.55}
              />
            </mesh>,
          ];
        })}
    </>
  );
}

/** A door leaf that swings (or slides) open as the person comes near, closed otherwise. */
function Door({ wall, door, who }: { wall: Wall; door: Opening; who: RefObject<Vec3> }) {
  const group = useRef<THREE.Group>(null);
  const open = useRef(0);
  const arc = useMemo(() => doorSwingArc(wall, door), [wall, door]);
  const [dx, dz] = wallDirection(wall);
  const centre = pointAlongWall(wall, door.offset + door.width / 2);
  const width = mmToM(door.width) - 0.02;
  const height = mmToM(door.height) - 0.01;
  // Closed: the leaf lies along the wall from its hinge. Open: 90° to the swing side (the same
  // arc the plan draws).
  const hingeAtStart = (door.swing ?? "in-left").endsWith("left");
  const closed = Math.atan2(dz, dx) + (hingeAtStart ? 0 : Math.PI);
  const target = arc
    ? Math.abs(arc.startAngle - closed) < 1e-6
      ? arc.endAngle
      : arc.startAngle
    : closed;

  useFrame((_, dt) => {
    const p = who.current;
    const near = p ? Math.hypot(p[0] - mmToM(centre[0]), p[2] - mmToM(centre[1])) < 1.7 : false;
    open.current += ((near ? 1 : 0) - open.current) * Math.min(1, dt * 4);
    const g = group.current;
    if (!g) return;
    if (arc) {
      const a = closed + (target - closed) * open.current;
      g.rotation.y = -a;
    } else if (door.swing === "sliding") {
      const slide = mmToM(door.width) * 0.95 * open.current;
      g.position.set(
        mmToM(centre[0]) + dx * slide - (dx * width) / 2,
        0,
        mmToM(centre[1]) + dz * slide - (dz * width) / 2,
      );
    }
  });

  if ((door.swing ?? "in-left") === "none") return null;
  if (arc) {
    return (
      <group
        ref={group}
        position={[mmToM(arc.hinge[0]), 0, mmToM(arc.hinge[1])]}
        rotation={[0, -closed, 0]}
      >
        <mesh position={[width / 2, height / 2, 0]} castShadow>
          <boxGeometry args={[width, height, 0.04]} />
          <meshStandardMaterial color="#d9cbb3" roughness={0.6} />
        </mesh>
      </group>
    );
  }
  // Sliding: a leaf in the wall plane, offset slightly to the room side.
  const nx = -dz * (mmToM(wall.thickness) / 2 + 0.03);
  const nz = dx * (mmToM(wall.thickness) / 2 + 0.03);
  return (
    <group position={[nx, 0, nz]}>
      <group
        ref={group}
        position={[mmToM(centre[0]) - (dx * width) / 2, 0, mmToM(centre[1]) - (dz * width) / 2]}
        rotation={[0, -Math.atan2(dz, dx), 0]}
      >
        <mesh position={[width / 2, height / 2, 0]}>
          <boxGeometry args={[width, height, 0.03]} />
          <meshStandardMaterial color="#d9cbb3" transparent opacity={0.85} />
        </mesh>
      </group>
    </group>
  );
}

/** Catalog lights give light: pendants and lamps get a point light (a few, nearest first). */
function lampsOf(
  floor: Floor,
  variants: Record<string, PlannerVariant>,
): { id: string; pos: Vec3 }[] {
  const out: { id: string; pos: Vec3 }[] = [];
  for (const i of floor.items) {
    const v = i.variantId ? variants[i.variantId] : undefined;
    if (!v || v.categorySlug !== "lighting") continue;
    const y = v.placement === "ceiling" ? i.pos[1] : i.pos[1] + v.heightMm * 0.85;
    out.push({ id: i.id, pos: [mmToM(i.pos[0]), mmToM(y), mmToM(i.pos[2])] });
  }
  return out.slice(0, 8);
}

/**
 * A simple person, 1.75 m tall, built from primitives (no external model), with a walk cycle
 * driven by the actual speed and a slight idle sway.
 */
function Avatar({ world, visible }: { world: RefObject<TourWorld | null>; visible: boolean }) {
  const root = useRef<THREE.Group>(null);
  const legL = useRef<THREE.Group>(null);
  const legR = useRef<THREE.Group>(null);
  const armL = useRef<THREE.Group>(null);
  const armR = useRef<THREE.Group>(null);
  const body = useRef<THREE.Group>(null);
  const phase = useRef(0);
  useFrame((state, dt) => {
    const w = world.current;
    const g = root.current;
    if (!w || !g) return;
    const [x, y, z] = w.position();
    g.position.set(x, y, z);
    g.rotation.y = w.yaw;
    const amp = Math.min(1, w.speed / 1.4) * 0.6;
    phase.current += dt * (2 + w.speed * 3.2);
    const s = Math.sin(phase.current);
    if (legL.current) legL.current.rotation.x = s * amp;
    if (legR.current) legR.current.rotation.x = -s * amp;
    if (armL.current) armL.current.rotation.x = -s * amp * 0.8;
    if (armR.current) armR.current.rotation.x = s * amp * 0.8;
    if (body.current)
      body.current.position.y =
        Math.abs(Math.cos(phase.current)) * 0.03 * (amp > 0.05 ? 1 : 0) +
        Math.sin(state.clock.elapsedTime * 1.6) * 0.004;
  });
  const skin = "#c99a78";
  const shirt = "#2f5d50";
  const trousers = "#3a3f4b";
  const limb = (len: number, r: number, colour: string) => (
    <mesh position={[0, -len / 2, 0]} castShadow>
      <capsuleGeometry args={[r, len - 2 * r, 4, 10]} />
      <meshStandardMaterial color={colour} roughness={0.8} />
    </mesh>
  );
  return (
    <group ref={root} visible={visible} data-testid="tour-avatar">
      <group ref={body}>
        {/* legs: hip at 0.92 m */}
        <group ref={legL} position={[-0.1, 0.92, 0]}>
          {limb(0.9, 0.075, trousers)}
        </group>
        <group ref={legR} position={[0.1, 0.92, 0]}>
          {limb(0.9, 0.075, trousers)}
        </group>
        {/* torso */}
        <mesh position={[0, 1.2, 0]} castShadow>
          <capsuleGeometry args={[0.17, 0.3, 4, 12]} />
          <meshStandardMaterial color={shirt} roughness={0.8} />
        </mesh>
        {/* arms: shoulders at 1.44 m */}
        <group ref={armL} position={[-0.23, 1.44, 0]}>
          {limb(0.62, 0.055, shirt)}
        </group>
        <group ref={armR} position={[0.23, 1.44, 0]}>
          {limb(0.62, 0.055, shirt)}
        </group>
        {/* neck and head: the top of the head is at 1.75 m */}
        <mesh position={[0, 1.53, 0]}>
          <cylinderGeometry args={[0.05, 0.055, 0.08, 10]} />
          <meshStandardMaterial color={skin} />
        </mesh>
        <mesh position={[0, AVATAR_HEIGHT_M - 0.11, 0]} castShadow>
          <sphereGeometry args={[0.11, 20, 16]} />
          <meshStandardMaterial color={skin} roughness={0.7} />
        </mesh>
        {/* nose: shows which way the person faces (−Z) */}
        <mesh position={[0, AVATAR_HEIGHT_M - 0.12, -0.11]}>
          <sphereGeometry args={[0.02, 8, 8]} />
          <meshStandardMaterial color={skin} />
        </mesh>
      </group>
    </group>
  );
}

/** Drives the camera from the person's position (first or third person); physics runs elsewhere. */
function Player({
  world,
  input,
  mode,
  eye,
  where,
}: {
  world: RefObject<TourWorld | null>;
  input: RefObject<InputState>;
  mode: Mode;
  eye: number;
  where: RefObject<Vec3>;
}) {
  const { camera } = useThree();
  useFrame(() => {
    const w = world.current;
    const inp = input.current;
    if (!w || !inp) return;
    const [x, , z] = w.position();
    where.current = w.position();
    const pitch = inp.pitch;
    if (mode === "first") {
      camera.position.set(x, eye, z);
      camera.rotation.set(pitch, w.yaw, 0, "YXZ");
    } else {
      // Behind and above the head, pulled in front of any wall behind the person.
      const back: Vec3 = [Math.sin(w.yaw), 0.25, Math.cos(w.yaw)];
      const n = Math.hypot(...back);
      const dir: Vec3 = [back[0] / n, back[1] / n, back[2] / n];
      const head: Vec3 = [x, 1.55, z];
      const dist = Math.max(0.35, Math.min(2.6, w.clearance(head, dir, 2.6) - 0.15));
      camera.position.set(
        head[0] + dir[0] * dist,
        head[1] + dir[1] * dist,
        head[2] + dir[2] * dist,
      );
      camera.rotation.set(pitch - 0.18, w.yaw, 0, "YXZ");
    }
  });
  return null;
}

function FpsProbe({ container }: { container: HTMLDivElement | null }) {
  const frames = useRef({ n: 0, t: performance.now() });
  useFrame(() => {
    if (!container) return;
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

// ---------------------------------------------------------------------------
// HUD
// ---------------------------------------------------------------------------

/** The plan from above with the person's position and heading; click a room to go there. */
function Minimap({
  floor,
  hud,
  onRoom,
  label,
}: {
  floor: Floor;
  hud: { x: number; z: number; yaw: number };
  onRoom: (roomId: string) => void;
  label: (r: Floor["rooms"][number]) => string;
}) {
  const xs = floor.walls.flatMap((w) => [w.a[0], w.b[0]]);
  const zs = floor.walls.flatMap((w) => [w.a[1], w.b[1]]);
  if (!xs.length) return null;
  const pad = 400;
  const x0 = Math.min(...xs) - pad;
  const z0 = Math.min(...zs) - pad;
  const w = Math.max(...xs) - x0 + pad;
  const h = Math.max(...zs) - z0 + pad;
  const px = mToMm(hud.x);
  const pz = mToMm(hud.z);
  const len = Math.max(w, h) * 0.06;
  return (
    <svg
      viewBox={`${x0} ${z0} ${w} ${h}`}
      className="h-40 w-40 rounded-md border border-border bg-background/90 shadow"
      role="img"
      aria-label="Minimap"
      data-testid="tour-minimap"
    >
      {floor.rooms.map((r) => (
        <polygon
          key={r.id}
          points={r.polygon.map((p) => p.join(",")).join(" ")}
          className="cursor-pointer fill-primary/10 hover:fill-primary/25"
          onClick={() => onRoom(r.id)}
        >
          <title>{label(r)}</title>
        </polygon>
      ))}
      {floor.walls.map((wl) => (
        <line
          key={wl.id}
          x1={wl.a[0]}
          y1={wl.a[1]}
          x2={wl.b[0]}
          y2={wl.b[1]}
          stroke="currentColor"
          strokeWidth={Math.max(wl.thickness, w / 80)}
        />
      ))}
      <circle cx={px} cy={pz} r={len / 2.2} fill="#dc2626" data-testid="tour-minimap-me" />
      <line
        x1={px}
        y1={pz}
        x2={px - Math.sin(hud.yaw) * len * 1.6}
        y2={pz - Math.cos(hud.yaw) * len * 1.6}
        stroke="#dc2626"
        strokeWidth={len / 3}
        strokeLinecap="round"
      />
    </svg>
  );
}

/** Touch joystick: drag the knob to walk (up = forward). */
function Joystick({ input }: { input: RefObject<InputState> }) {
  const [knob, setKnob] = useState<[number, number]>([0, 0]);
  const origin = useRef<[number, number] | null>(null);
  const R = 48;
  const set = (v: [number, number]) => {
    setKnob(v);
    if (input.current) input.current.joy = [v[0] / R, v[1] / R];
  };
  return (
    <div
      className="absolute bottom-6 start-6 flex size-32 touch-none items-center justify-center rounded-full border-2 border-white/70 bg-black/20"
      data-testid="tour-joystick"
      onPointerDown={(e) => {
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        const r = e.currentTarget.getBoundingClientRect();
        origin.current = [r.left + r.width / 2, r.top + r.height / 2];
      }}
      onPointerMove={(e) => {
        e.stopPropagation();
        if (!origin.current) return;
        let dx = e.clientX - origin.current[0];
        let dy = e.clientY - origin.current[1];
        const d = Math.hypot(dx, dy);
        if (d > R) {
          dx = (dx / d) * R;
          dy = (dy / d) * R;
        }
        set([dx, dy]);
      }}
      onPointerUp={(e) => {
        e.stopPropagation();
        origin.current = null;
        set([0, 0]);
      }}
      onPointerCancel={() => {
        origin.current = null;
        set([0, 0]);
      }}
    >
      <div
        className="size-12 rounded-full bg-white/80 shadow"
        style={{ transform: `translate(${knob[0]}px, ${knob[1]}px)` }}
      />
    </div>
  );
}

function ItemCard({
  item,
  onClose,
  canBuy,
}: {
  item: PlacedItem;
  onClose: () => void;
  canBuy: boolean;
}) {
  const t = useTranslations("tour");
  const tp = useTranslations("planner");
  const locale = useLocale();
  const v = useCatalog((s) => (item.variantId ? s.variants[item.variantId] : undefined));
  const [state, setState] = useState<"idle" | "adding" | "added" | "failed">("idle");
  const size = item.custom ?? v;
  return (
    <div
      className="absolute end-4 top-20 grid w-72 gap-2 rounded-lg border border-border bg-background p-4 shadow-lg"
      data-testid="tour-item-card"
      role="dialog"
      aria-label={t("itemCard")}
    >
      <button
        type="button"
        onClick={onClose}
        className="absolute end-2 top-2 rounded p-1 hover:bg-muted"
        aria-label={t("close")}
      >
        <X aria-hidden className="size-4" />
      </button>
      <h2 className="pe-6 font-semibold">
        {item.custom ? item.custom.name : v ? (locale === "ar" ? v.titleAr : v.titleEn) : "…"}
      </h2>
      {size ? (
        <p className="text-sm text-muted-foreground" dir="ltr">
          {formatLength(size.widthMm, "cm")} × {formatLength(size.depthMm, "cm")} ×{" "}
          {formatLength(size.heightMm, "cm")}
        </p>
      ) : null}
      {item.custom ? (
        <Badge>{tp("own.notForSale")}</Badge>
      ) : v ? (
        <>
          <p className="text-lg font-semibold" data-testid="tour-item-price">
            {formatPrice(v.priceMinor, v.currency, locale)}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {canBuy ? (
              <Button
                size="sm"
                disabled={state === "adding" || v.stock < 1}
                onClick={async () => {
                  setState("adding");
                  const failure = await addToCart(v.variantId, 1);
                  if (failure) return setState("failed");
                  await loadCart();
                  setState("added");
                }}
                data-testid="tour-add-to-cart"
              >
                {v.stock < 1 ? t("soldOut") : t("addToCart")}
              </Button>
            ) : null}
            <Link
              href={`/p/${v.slug}`}
              className="text-sm text-primary hover:underline"
              target="_blank"
            >
              {t("viewProduct")}
            </Link>
          </div>
          {state === "added" ? (
            <p className="text-sm text-green-700" data-testid="tour-added">
              {t("added")}{" "}
              <Link href="/cart" className="underline">
                {t("viewCart")}
              </Link>
            </p>
          ) : state === "failed" ? (
            <p className="text-sm text-destructive">{t("addFailed")}</p>
          ) : null}
        </>
      ) : (
        <Spinner label={tp("loading")} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The tour
// ---------------------------------------------------------------------------

export function TourView({
  scene,
  title,
  backHref,
  backLabel,
  canBuy = true,
}: {
  scene: Scene;
  title: string;
  backHref: string;
  backLabel: string;
  canBuy?: boolean;
}) {
  const t = useTranslations("tour");
  const tp = useTranslations("planner");
  const floor = scene.floors[0]!;
  const variants = useCatalog((s) => s.variants);
  const sizes = useMemo(() => sizeOf(variants), [variants]);
  const containerRef = useRef<HTMLDivElement>(null);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const world = useRef<TourWorld | null>(null);
  const steps = useRef(0);
  const input = useRef<InputState>({ keys: new Set(), joy: [0, 0], pitch: -0.05 });
  const where = useRef<Vec3>([0, 0, 0]);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [mode, setMode] = useState<Mode>("first");
  const [light, setLight] = useState<LightPreset>("day");
  const [eye, setEye] = useState(DEFAULT_EYE_M);
  const [card, setCard] = useState<PlacedItem | null>(null);
  const [help, setHelp] = useState(true);
  const [hud, setHud] = useState({ x: 0, z: 0, yaw: 0 });
  const [touch, setTouch] = useState(false);
  const fps =
    typeof window !== "undefined" && new URLSearchParams(window.location.search).has("fps");

  useEffect(() => setContainer(containerRef.current), []);
  useEffect(() => {
    const ids = [...new Set(floor.items.flatMap((i) => (i.variantId ? [i.variantId] : [])))];
    if (ids.length) void ensureVariants(ids);
  }, [floor.items]);
  useEffect(() => {
    const coarse = window.matchMedia("(pointer: coarse)").matches;
    setTouch(coarse || new URLSearchParams(window.location.search).has("touch"));
  }, []);

  const roomLabel = useCallback(
    (r: Floor["rooms"][number]) => r.name || tp(`roomTypes.${r.type}`),
    [tp],
  );

  /** Where the tour starts: ?room=<id>, else the first room, else the middle of the plan (m). */
  const start = useMemo((): [number, number] => {
    const wanted =
      typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("room")
        : null;
    const room = floor.rooms.find((r) => r.id === wanted) ?? floor.rooms[0];
    if (room) {
      const c = polygonCentroid(room.polygon);
      return [mmToM(c[0]), mmToM(c[1])];
    }
    const xs = floor.walls.flatMap((w) => [w.a[0], w.b[0]]);
    const zs = floor.walls.flatMap((w) => [w.a[1], w.b[1]]);
    if (!xs.length) return [2, 2];
    return [
      mmToM((Math.min(...xs) + Math.max(...xs)) / 2),
      mmToM((Math.min(...zs) + Math.max(...zs)) / 2),
    ];
  }, [floor]);

  // (Re)build the physics world when the colliders change (e.g. product sizes arrive), keeping
  // the person where they are.
  const colliders = useMemo(() => tourColliders(floor, sizes), [floor, sizes]);
  useEffect(() => {
    let cancelled = false;
    loadRapier()
      .then((R) => {
        if (cancelled) return;
        const old = world.current;
        const at: [number, number] = old ? [old.position()[0], old.position()[2]] : start;
        const next = new TourWorld(R, colliders, at);
        next.yaw = old?.yaw ?? 0;
        if (!old) next.teleport(at[0], at[1]);
        else if (!next.isFree(at[0], at[1])) next.teleport(at[0], at[1]);
        world.current = next;
        old?.dispose();
        setReady(true);
      })
      .catch(() => setFailed(true));
    return () => {
      cancelled = true;
    };
  }, [colliders, start]);
  useEffect(
    () => () => {
      world.current?.dispose();
      world.current = null;
    },
    [],
  );

  // Physics at a fixed 60 Hz, independent of the frame rate: a slow or stalled render never slows
  // the person down or lets them tunnel (long gaps are split into 1/60 s steps, up to 1 s behind).
  useEffect(() => {
    const STEP = 1 / 60;
    let last = performance.now();
    let acc = 0;
    const id = window.setInterval(() => {
      const now = performance.now();
      acc = Math.min(acc + (now - last) / 1000, 1);
      last = now;
      const w = world.current;
      if (!w) return;
      const k = input.current.keys;
      const on = (...names: string[]) => (names.some((n) => k.has(n)) ? 1 : 0);
      const move: TourInput = {
        forward: on("w", "arrowup") - on("s", "arrowdown") - input.current.joy[1],
        right: on("d") - on("a") + input.current.joy[0],
        run: k.has("shift"),
      };
      const turn = on("arrowleft", "q") - on("arrowright", "e");
      while (acc >= STEP) {
        w.yaw += turn * 1.9 * STEP;
        w.step(move, STEP);
        steps.current++;
        acc -= STEP;
      }
    }, 1000 / 60);
    return () => window.clearInterval(id);
  }, []);

  // HUD and test hooks: position and heading, 10 times a second.
  useEffect(() => {
    const el = containerRef.current;
    const id = window.setInterval(() => {
      const w = world.current;
      if (!w || !el) return;
      const [x, , z] = w.position();
      setHud({ x, z, yaw: w.yaw });
      el.dataset.x = String(Math.round(mToMm(x)));
      el.dataset.z = String(Math.round(mToMm(z)));
      el.dataset.yaw = String(Math.round((w.yaw * 180) / Math.PI));
      // Diagnostics for tests: physics steps taken and the keys held.
      el.dataset.steps = String(steps.current);
      el.dataset.keys = [...input.current.keys].join(" ");
    }, 100);
    if (el)
      (el as HTMLDivElement & { __tour?: unknown }).__tour = {
        position: () => world.current?.position().map((v) => Math.round(mToMm(v))),
        /** Places the person at (x, z) mm facing yawDeg (0 = −Z). */
        teleport: (x: number, z: number, yawDeg = 0) =>
          world.current?.teleport(mmToM(x), mmToM(z), (yawDeg * Math.PI) / 180),
        /** Looks up (+) or down (−) by pitchDeg. */
        look: (pitchDeg: number) => {
          input.current.pitch = (pitchDeg * Math.PI) / 180;
        },
      };
    return () => window.clearInterval(id);
  }, []);

  // Keyboard: WASD / arrows to walk and turn, Shift to run.
  useEffect(() => {
    const typing = (e: KeyboardEvent) =>
      e.target instanceof HTMLElement && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName);
    const down = (e: KeyboardEvent) => {
      if (typing(e)) return;
      const k = e.key.toLowerCase();
      if (["arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(k)) e.preventDefault();
      input.current.keys.add(k);
      setHelp(false);
    };
    const up = (e: KeyboardEvent) => input.current.keys.delete(e.key.toLowerCase());
    const clear = () => input.current.keys.clear();
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", clear);
    };
  }, []);

  // Drag anywhere on the view to look around (mouse and touch).
  const look = useRef<{ x: number; y: number; id: number } | null>(null);
  const onPointerDown = (e: ReactPointerEvent) => {
    look.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
  };
  const onPointerMove = (e: ReactPointerEvent) => {
    const l = look.current;
    const w = world.current;
    if (!l || l.id !== e.pointerId || !w) return;
    const dx = e.clientX - l.x;
    const dy = e.clientY - l.y;
    look.current = { ...l, x: e.clientX, y: e.clientY };
    w.yaw += dx * 0.005;
    input.current.pitch = Math.max(-1.2, Math.min(1.2, input.current.pitch + dy * 0.004));
    if (Math.abs(dx) + Math.abs(dy) > 2) setHelp(false);
  };
  const onPointerUp = () => {
    look.current = null;
  };

  const goToRoom = (roomId: string) => {
    const r = floor.rooms.find((x) => x.id === roomId);
    if (!r || !world.current) return;
    const c = polygonCentroid(r.polygon);
    world.current.teleport(mmToM(c[0]), mmToM(c[1]));
  };

  const screenshot = () => {
    const canvas = containerRef.current?.querySelector("canvas");
    if (!canvas) return;
    const a = document.createElement("a");
    a.href = canvas.toDataURL("image/png");
    a.download = `${title.replace(/[^\w-]+/g, "-").toLowerCase() || "tour"}.png`;
    a.click();
  };

  const onItemClick = (e: ThreeEvent<MouseEvent>, item: PlacedItem) => {
    if (e.delta > 6) return; // a drag to look, not a click
    e.stopPropagation();
    setCard(item);
  };

  const lights = LIGHTS[light];
  const [quality] = useQuality();
  /** Items drawn as plain boxes, grouped by size and colour: one instanced mesh per group. */
  const boxGroups = useMemo(() => {
    const groups = new Map<string, { key: string; v: Renderable; items: PlacedItem[] }>();
    for (const item of floor.items) {
      const v = renderable(item, variants);
      if (!v || v.modelUrls.length > 0) continue;
      const key = `${v.widthMm}x${v.depthMm}x${v.heightMm}-${v.colour ?? ""}`;
      const g = groups.get(key) ?? { key, v, items: [] };
      g.items.push(item);
      groups.set(key, g);
    }
    return [...groups.values()];
  }, [floor.items, variants]);
  const lamps = useMemo(() => lampsOf(floor, variants), [floor, variants]);
  // A room without a catalog light still has its ordinary ceiling light in the evening and at night.
  const roomLights = useMemo(
    () =>
      floor.rooms
        .filter(
          (r) => !lamps.some((l) => pointInPolygon([mToMm(l.pos[0]), mToMm(l.pos[2])], r.polygon)),
        )
        .map((r) => {
          const c = polygonCentroid(r.polygon);
          return {
            id: r.id,
            pos: [mmToM(c[0]), mmToM(floor.ceilingHeight) - 0.15, mmToM(c[1])] as Vec3,
          };
        }),
    [floor.rooms, floor.ceilingHeight, lamps],
  );
  const walls = useMemo(() => new Map(floor.walls.map((w) => [w.id, w])), [floor.walls]);
  const bounds = useMemo(() => {
    const xs = floor.walls.flatMap((w) => [w.a[0], w.b[0]]);
    const zs = floor.walls.flatMap((w) => [w.a[1], w.b[1]]);
    return xs.length
      ? {
          cx: mmToM((Math.min(...xs) + Math.max(...xs)) / 2),
          cz: mmToM((Math.min(...zs) + Math.max(...zs)) / 2),
        }
      : { cx: 2, cz: 2 };
  }, [floor.walls]);

  const presetIcon: Record<LightPreset, ReactNode> = {
    day: <Sun aria-hidden className="size-4" />,
    evening: <Sunset aria-hidden className="size-4" />,
    night: <Moon aria-hidden className="size-4" />,
  };

  return (
    <div className="flex h-full min-h-[420px] flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
        <Link
          href={backHref}
          className="text-sm text-primary hover:underline"
          data-testid="tour-back"
        >
          {backLabel}
        </Link>
        <h1 className="me-auto truncate font-semibold">
          {t("title")} · {title}
        </h1>
        <div role="group" aria-label={t("view")} className="flex rounded-md border border-border">
          {(["first", "third"] as Mode[]).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => setMode(m)}
              className={`flex items-center gap-1 px-2 py-1 text-sm ${mode === m ? "bg-primary text-primary-foreground" : ""}`}
              data-testid={`tour-mode-${m}`}
            >
              {m === "first" ? (
                <Footprints aria-hidden className="size-4" />
              ) : (
                <User aria-hidden className="size-4" />
              )}
              {t(`modes.${m}`)}
            </button>
          ))}
        </div>
        <div
          role="group"
          aria-label={t("lighting")}
          className="flex rounded-md border border-border"
        >
          {(["day", "evening", "night"] as LightPreset[]).map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={light === p}
              aria-label={t(`lights.${p}`)}
              title={t(`lights.${p}`)}
              onClick={() => setLight(p)}
              className={`px-2 py-1 ${light === p ? "bg-primary text-primary-foreground" : ""}`}
              data-testid={`tour-light-${p}`}
            >
              {presetIcon[p]}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-sm">
          {t("eyeHeight")}
          <input
            type="range"
            min={1.2}
            max={1.95}
            step={0.05}
            value={eye}
            onChange={(e) => setEye(Number(e.target.value))}
            disabled={mode !== "first"}
            data-testid="tour-eye"
            aria-valuetext={`${Math.round(eye * 100)} cm`}
          />
          <span dir="ltr" className="w-14 tabular-nums">
            {Math.round(eye * 100)} cm
          </span>
        </label>
        <QualitySelect />
        <Button size="sm" variant="outline" onClick={screenshot} data-testid="tour-screenshot">
          <Camera aria-hidden className="size-4" /> {t("screenshot")}
        </Button>
      </div>
      <div
        ref={containerRef}
        className="relative min-h-0 flex-1 touch-none select-none bg-black"
        data-testid="tour-view"
        data-mode={mode}
        data-light={light}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerUp}
      >
        {failed ? (
          <Alert variant="error" className="m-6">
            {t("failed")}
          </Alert>
        ) : (
          <Canvas
            key={`q-${quality.name}`}
            shadows={quality.shadows ? "soft" : false}
            dpr={quality.dpr}
            gl={{ preserveDrawingBuffer: true, antialias: quality.antialias }}
            camera={{ position: [start[0], eye, start[1]], fov: 70, near: 0.05, far: 120 }}
            aria-label={t("canvasLabel")}
          >
            <color attach="background" args={[lights.sky]} />
            <hemisphereLight args={["#ffffff", "#b8ad9c", lights.hemi]} />
            <ambientLight intensity={light === "night" ? 0.04 : 0.15} />
            {lights.sun > 0 ? (
              <directionalLight
                position={[bounds.cx + 6, 9, bounds.cz + 4]}
                intensity={lights.sun}
                color={lights.sunColour}
                castShadow={quality.shadows}
                shadow-mapSize={[quality.shadowMapSize, quality.shadowMapSize]}
                shadow-bias={-0.0005}
                shadow-radius={4}
                shadow-camera-left={-12}
                shadow-camera-right={12}
                shadow-camera-top={12}
                shadow-camera-bottom={-12}
              />
            ) : null}
            {lights.lamp > 0
              ? lamps.map((l) => (
                  <pointLight
                    key={l.id}
                    position={l.pos}
                    intensity={lights.lamp}
                    distance={7}
                    decay={1.6}
                    color="#ffd9a8"
                  />
                ))
              : null}
            {lights.lamp > 0
              ? roomLights.map((l) => (
                  <pointLight
                    key={`room-${l.id}`}
                    position={l.pos}
                    intensity={lights.lamp * 0.6}
                    distance={9}
                    decay={1.4}
                    color="#fff1dc"
                  />
                ))
              : null}
            {lamps.map((l) => (
              <mesh key={`bulb-${l.id}`} position={[l.pos[0], l.pos[1] - 0.02, l.pos[2]]}>
                <sphereGeometry args={[0.05, 12, 12]} />
                <meshStandardMaterial
                  color="#fff3dd"
                  emissive="#ffd9a8"
                  emissiveIntensity={lights.lamp > 0 ? 3 : 0.2}
                />
              </mesh>
            ))}
            {floor.rooms.map((r) => (
              <Room
                key={r.id}
                polygon={r.polygon}
                material={r.floorMaterial}
                ceiling={floor.ceilingHeight}
              />
            ))}
            <Walls floor={floor} />
            <Windows floor={floor} colour={lights.window} />
            {floor.openings
              .filter((o) => o.type === "door")
              .flatMap((o) => {
                const w = walls.get(o.wallId);
                return w ? [<Door key={o.id} wall={w} door={o} who={where} />] : [];
              })}
            {boxGroups.map((g) => (
              <Instances key={g.key} limit={g.items.length} castShadow receiveShadow>
                <boxGeometry args={[mmToM(g.v.widthMm), mmToM(g.v.heightMm), mmToM(g.v.depthMm)]} />
                <meshStandardMaterial color={g.v.colour ?? "#cfc8bd"} roughness={0.8} />
                {g.items.map((item) => (
                  <Instance
                    key={item.id}
                    position={[
                      mmToM(item.pos[0]),
                      mmToM(item.pos[1]) + mmToM(g.v.heightMm) / 2,
                      mmToM(item.pos[2]),
                    ]}
                    rotation={[0, (item.rotY * Math.PI) / 180, 0]}
                    onClick={(e: ThreeEvent<MouseEvent>) => onItemClick(e, item)}
                  />
                ))}
              </Instances>
            ))}
            {floor.items.map((item) => {
              const v = renderable(item, variants);
              // Plain boxes are drawn instanced above.
              if (!v || v.modelUrls.length === 0) return null;
              return (
                <group
                  key={item.id}
                  position={[mmToM(item.pos[0]), mmToM(item.pos[1]), mmToM(item.pos[2])]}
                  rotation={[0, (item.rotY * Math.PI) / 180, 0]}
                  onClick={(e) => onItemClick(e, item)}
                >
                  <ItemModel v={v} />
                </group>
              );
            })}
            {/* Ground outside the home. */}
            <mesh
              rotation={[-Math.PI / 2, 0, 0]}
              position={[bounds.cx, -0.005, bounds.cz]}
              receiveShadow
            >
              <planeGeometry args={[120, 120]} />
              <meshStandardMaterial color={light === "night" ? "#1f2a1f" : "#9fb08a"} />
            </mesh>
            <Avatar world={world} visible={mode === "third"} />
            <Player world={world} input={input} mode={mode} eye={eye} where={where} />
            {fps ? <FpsProbe container={container} /> : null}
            <StudioEnvironment
              intensity={light === "day" ? 0.45 : light === "evening" ? 0.2 : 0.04}
            />
            <QualityProbe />
            <Effects enabled={quality.ao} />
          </Canvas>
        )}
        {!ready && !failed ? (
          <div className="absolute inset-0 flex items-center justify-center">
            <Spinner label={t("loading")} />
          </div>
        ) : null}
        {help && ready ? (
          <p
            className="pointer-events-none absolute start-1/2 top-4 -translate-x-1/2 rounded bg-black/60 px-3 py-1.5 text-center text-sm text-white rtl:translate-x-1/2"
            data-testid="tour-help"
          >
            {touch ? t("helpTouch") : t("helpKeys")}
          </p>
        ) : null}
        <div
          className="absolute bottom-4 end-4 grid justify-items-end gap-2"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div
            className="flex max-w-xs flex-wrap justify-end gap-1"
            role="group"
            aria-label={t("rooms")}
          >
            <MapIcon aria-hidden className="size-4 self-center text-white" />
            {floor.rooms.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => goToRoom(r.id)}
                className="rounded-full bg-background/90 px-2.5 py-1 text-xs shadow hover:bg-background"
                data-testid={`teleport-${r.id}`}
              >
                {roomLabel(r)}
              </button>
            ))}
          </div>
          <Minimap floor={floor} hud={hud} onRoom={goToRoom} label={roomLabel} />
        </div>
        {touch ? <Joystick input={input} /> : null}
        {card ? (
          <div onPointerDown={(e) => e.stopPropagation()}>
            <ItemCard item={card} onClose={() => setCard(null)} canBuy={canBuy} />
          </div>
        ) : null}
        {fps ? (
          <span
            className="absolute start-3 top-3 rounded bg-background/80 px-2 text-xs"
            data-testid="fps"
          >
            FPS: {container?.dataset.fps ?? "…"}
          </span>
        ) : null}
      </div>
    </div>
  );
}

export default TourView;
