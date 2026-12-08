import type { Scene } from "@homecraft/scene-schema";

/**
 * Small static SVG of a plan (rooms and walls) for "My homes" and the sample gallery.
 * Server-renderable: no canvas, no JavaScript.
 */
export function PlanPreview({
  scene,
  className,
  label,
}: {
  scene: unknown;
  className?: string;
  label: string;
}) {
  const floor = (scene as Scene | null)?.floors?.[0];
  const walls = floor?.walls ?? [];
  if (!floor || walls.length === 0) {
    return (
      <div
        className={`grid place-items-center bg-muted text-xs text-muted-foreground ${className ?? ""}`}
        role="img"
        aria-label={label}
      >
        —
      </div>
    );
  }
  const xs = walls.flatMap((w) => [w.a[0], w.b[0]]);
  const zs = walls.flatMap((w) => [w.a[1], w.b[1]]);
  const pad = 400;
  const minX = Math.min(...xs) - pad;
  const minZ = Math.min(...zs) - pad;
  const width = Math.max(...xs) - minX + pad;
  const height = Math.max(...zs) - minZ + pad;
  return (
    <svg
      viewBox={`${minX} ${minZ} ${width} ${height}`}
      className={className}
      role="img"
      aria-label={label}
      preserveAspectRatio="xMidYMid meet"
    >
      {floor.rooms.map((r) => (
        <polygon key={r.id} points={r.polygon.map((p) => p.join(",")).join(" ")} fill="#efe9df" />
      ))}
      {walls.map((w) => (
        <line
          key={w.id}
          x1={w.a[0]}
          y1={w.a[1]}
          x2={w.b[0]}
          y2={w.b[1]}
          stroke="#3f3a36"
          strokeWidth={Math.max(w.thickness, 120)}
          strokeLinecap="square"
        />
      ))}
    </svg>
  );
}
