"use client";

import { ContactShadows, Line, OrbitControls, useGLTF } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { type DisplayUnit, formatLength, mmToM } from "@homecraft/geometry";
import { Component, type ReactNode, type RefObject, Suspense, useMemo, useRef } from "react";
import { Vector3 } from "three";

export interface DimensionsMm {
  width: number;
  depth: number;
  height: number;
}

export interface ProductViewer3DProps {
  /** Absolute URL of a normalised GLB (origin bottom-centre, facing +Z, exact declared size). */
  modelUrl?: string | null;
  /** Declared W × D × H in integer millimetres — drawn by the overlay at true scale. */
  dimensionsMm: DimensionsMm;
  unit?: DisplayUnit;
  showDimensions?: boolean;
  className?: string;
  /** Accessible description of the 3D view. */
  label: string;
}

function Model({ url }: { url: string }) {
  // meshopt-compressed GLBs are supported by default (useGLTF's meshopt decoder).
  const { scene } = useGLTF(url);
  const clone = useMemo(() => scene.clone(true), [scene]);
  return <primitive object={clone} />;
}

/** Dimension-accurate stand-in when a variant has no approved model yet (plan section 1). */
function PlaceholderBox({ w, h, d }: { w: number; h: number; d: number }) {
  return (
    <mesh position={[0, h / 2, 0]}>
      <boxGeometry args={[w, h, d]} />
      <meshStandardMaterial color="#c9c4bb" transparent opacity={0.85} />
    </mesh>
  );
}

type Anchor = [number, number, number];

/** Overlay geometry in metres: where the W/D/H lines go and where their labels are anchored. */
function overlayGeometry(mm: DimensionsMm) {
  const w = mmToM(mm.width);
  const d = mmToM(mm.depth);
  const h = mmToM(mm.height);
  const gap = Math.max(w, d, h) * 0.06;
  const x0 = -w / 2;
  const x1 = w / 2;
  const z0 = -d / 2;
  const z1 = d / 2;
  return {
    lines: [
      [
        [x0, 0, z1 + gap],
        [x1, 0, z1 + gap],
      ],
      [
        [x1 + gap, 0, z0],
        [x1 + gap, 0, z1],
      ],
      [
        [x1 + gap, 0, z1 + gap],
        [x1 + gap, h, z1 + gap],
      ],
    ] as [Anchor, Anchor][],
    anchors: [
      [0, 0, z1 + gap * 2],
      [x1 + gap * 2, 0, 0],
      [x1 + gap * 2, h / 2, z1 + gap],
    ] as Anchor[],
  };
}

/** W (along X, front edge), D (along Z, right edge), H (vertical, front-right corner). */
function DimensionLines({ mm }: { mm: DimensionsMm }) {
  const { lines } = overlayGeometry(mm);
  return (
    <group>
      {lines.map((points, i) => (
        <Line key={i} points={points} color="#1f5e4b" lineWidth={2} />
      ))}
    </group>
  );
}

const projected = new Vector3();

/**
 * Moves the HTML labels (rendered outside the canvas) to the screen position of their 3D anchors
 * every frame. Plain DOM labels stay accessible and testable.
 */
function LabelProjector({
  anchors,
  refs,
}: {
  anchors: Anchor[];
  refs: RefObject<HTMLSpanElement | null>[];
}) {
  const { camera, size } = useThree();
  useFrame(() => {
    anchors.forEach((anchor, i) => {
      const el = refs[i]?.current;
      if (!el) return;
      projected.set(...anchor).project(camera);
      const x = (projected.x * 0.5 + 0.5) * size.width;
      const y = (-projected.y * 0.5 + 0.5) * size.height;
      el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
      el.style.visibility = projected.z < 1 ? "visible" : "hidden";
    });
  });
  return null;
}

class ModelErrorBoundary extends Component<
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

/**
 * Reusable product 3D viewer (Sprint 2): orbit, zoom and a W × D × H overlay at true scale.
 * 1 scene unit = 1 metre; conversions go through @homecraft/geometry only (rule 1).
 */
export function ProductViewer3D({
  modelUrl,
  dimensionsMm,
  unit = "cm",
  showDimensions = true,
  className,
  label,
}: ProductViewer3DProps) {
  const w = mmToM(dimensionsMm.width);
  const h = mmToM(dimensionsMm.height);
  const d = mmToM(dimensionsMm.depth);
  const size = Math.max(w, h, d);
  const placeholder = <PlaceholderBox w={w} h={h} d={d} />;
  const wRef = useRef<HTMLSpanElement>(null);
  const dRef = useRef<HTMLSpanElement>(null);
  const hRef = useRef<HTMLSpanElement>(null);
  const { anchors } = overlayGeometry(dimensionsMm);
  const labels = [
    { ref: wRef, testId: "dim-width", text: `W ${formatLength(dimensionsMm.width, unit)}` },
    { ref: dRef, testId: "dim-depth", text: `D ${formatLength(dimensionsMm.depth, unit)}` },
    { ref: hRef, testId: "dim-height", text: `H ${formatLength(dimensionsMm.height, unit)}` },
  ];

  return (
    <div
      className={className ?? "h-80 w-full overflow-hidden rounded-md bg-muted"}
      style={{ position: "relative" }}
      data-testid="product-viewer"
    >
      <Canvas
        camera={{ position: [size * 1.4, size * 1.0, size * 1.8], fov: 40, near: 0.01, far: 200 }}
        dpr={[1, 2]}
        aria-label={label}
        role="img"
      >
        <ambientLight intensity={0.7} />
        <directionalLight position={[3, 5, 4]} intensity={1.6} />
        <directionalLight position={[-4, 3, -2]} intensity={0.5} />
        <ModelErrorBoundary fallback={placeholder}>
          <Suspense fallback={placeholder}>
            {modelUrl ? <Model url={modelUrl} /> : placeholder}
          </Suspense>
        </ModelErrorBoundary>
        {showDimensions ? (
          <>
            <DimensionLines mm={dimensionsMm} />
            <LabelProjector anchors={anchors} refs={[wRef, dRef, hRef]} />
          </>
        ) : null}
        <ContactShadows position={[0, 0, 0]} opacity={0.35} scale={size * 4} blur={2} far={size} />
        <OrbitControls
          makeDefault
          target={[0, h / 2, 0]}
          enablePan={false}
          minDistance={size * 0.6}
          maxDistance={size * 6}
          maxPolarAngle={Math.PI / 2 - 0.02}
        />
      </Canvas>
      {showDimensions ? (
        <div className="pointer-events-none absolute inset-0">
          {labels.map((l) => (
            <span
              key={l.testId}
              ref={l.ref}
              data-testid={l.testId}
              dir="ltr"
              style={{ visibility: "hidden" }}
              // Physical `left`: positions come from screen-space projection, which RTL does not mirror.
              className="absolute left-0 top-0 whitespace-nowrap rounded bg-foreground/85 px-1.5 py-0.5 text-xs font-medium text-background shadow"
            >
              {l.text}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
