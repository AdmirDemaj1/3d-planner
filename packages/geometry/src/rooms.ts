import { type PlanPoint, signedPolygonAreaMm2 } from "./polygon.js";

/**
 * Room detection from the wall graph (Sprint 6): rooms are the bounded faces of the planar graph
 * formed by wall centrelines. Walls are split where they meet or cross, then faces are traced by
 * always taking the next edge clockwise. Dangling walls and the outer boundary are ignored.
 */

export interface Segment {
  a: readonly [number, number];
  b: readonly [number, number];
}

export interface DetectedRoom {
  /** Closed polygon (no repeated last point), integer mm, counter-clockwise in plan axes. */
  polygon: PlanPoint[];
  areaMm2: number;
}

/** Points closer than this are the same graph node (drawn walls end at exact snapped points). */
const NODE_TOLERANCE_MM = 2;
/** Faces smaller than this are slivers, not rooms (0.25 m²). */
const MIN_ROOM_AREA_MM2 = 250_000;

const key = (p: readonly [number, number]) =>
  `${Math.round(p[0] / NODE_TOLERANCE_MM)},${Math.round(p[1] / NODE_TOLERANCE_MM)}`;

/** Parameter t on segment s where point p lies (strictly inside), or null. */
function pointOnSegment(p: readonly [number, number], s: Segment): number | null {
  const dx = s.b[0] - s.a[0];
  const dz = s.b[1] - s.a[1];
  const len2 = dx * dx + dz * dz;
  if (len2 === 0) return null;
  const t = ((p[0] - s.a[0]) * dx + (p[1] - s.a[1]) * dz) / len2;
  if (t <= 1e-6 || t >= 1 - 1e-6) return null;
  const px = s.a[0] + dx * t;
  const pz = s.a[1] + dz * t;
  return Math.hypot(px - p[0], pz - p[1]) <= NODE_TOLERANCE_MM ? t : null;
}

/** Proper crossing point of two segments (interiors intersect), or null. */
function crossing(s: Segment, u: Segment): [number, number] | null {
  const r = [s.b[0] - s.a[0], s.b[1] - s.a[1]];
  const q = [u.b[0] - u.a[0], u.b[1] - u.a[1]];
  const denom = r[0]! * q[1]! - r[1]! * q[0]!;
  if (Math.abs(denom) < 1e-9) return null; // parallel
  const w = [u.a[0] - s.a[0], u.a[1] - s.a[1]];
  const t = (w[0]! * q[1]! - w[1]! * q[0]!) / denom;
  const v = (w[0]! * r[1]! - w[1]! * r[0]!) / denom;
  if (t <= 1e-6 || t >= 1 - 1e-6 || v <= 1e-6 || v >= 1 - 1e-6) return null;
  return [s.a[0] + r[0]! * t, s.a[1] + r[1]! * t];
}

/** Splits segments at T-junctions and crossings so the graph only meets at endpoints. */
export function splitSegments(segments: readonly Segment[]): Segment[] {
  const cuts: number[][] = segments.map(() => []);
  segments.forEach((s, i) => {
    segments.forEach((u, j) => {
      if (i === j) return;
      for (const p of [u.a, u.b]) {
        const t = pointOnSegment(p, s);
        if (t !== null) cuts[i]!.push(t);
      }
      if (i < j) {
        const x = crossing(s, u);
        if (x) {
          const ts = pointOnSegment(x, s);
          const tu = pointOnSegment(x, u);
          if (ts !== null) cuts[i]!.push(ts);
          if (tu !== null) cuts[j]!.push(tu);
        }
      }
    });
  });
  const out: Segment[] = [];
  segments.forEach((s, i) => {
    const ts = [0, ...[...new Set(cuts[i])].sort((x, y) => x - y), 1];
    for (let k = 0; k < ts.length - 1; k++) {
      const p = (t: number): [number, number] => [
        s.a[0] + (s.b[0] - s.a[0]) * t,
        s.a[1] + (s.b[1] - s.a[1]) * t,
      ];
      const a = p(ts[k]!);
      const b = p(ts[k + 1]!);
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) > NODE_TOLERANCE_MM) out.push({ a, b });
    }
  });
  return out;
}

/** Detects rooms (bounded faces) from wall centrelines. Deterministic order (largest first). */
export function detectRooms(walls: readonly Segment[]): DetectedRoom[] {
  const segments = splitSegments(walls);
  const nodes = new Map<string, [number, number]>();
  const adjacency = new Map<string, Set<string>>();
  const addEdge = (p: readonly [number, number], q: readonly [number, number]) => {
    const kp = key(p);
    const kq = key(q);
    if (kp === kq) return;
    if (!nodes.has(kp)) nodes.set(kp, [p[0], p[1]]);
    if (!nodes.has(kq)) nodes.set(kq, [q[0], q[1]]);
    if (!adjacency.has(kp)) adjacency.set(kp, new Set());
    if (!adjacency.has(kq)) adjacency.set(kq, new Set());
    adjacency.get(kp)!.add(kq);
    adjacency.get(kq)!.add(kp);
  };
  for (const s of segments) addEdge(s.a, s.b);

  // Repeatedly prune dangling walls (degree-1 nodes): they cannot bound a room.
  let pruned = true;
  while (pruned) {
    pruned = false;
    for (const [k, neighbours] of adjacency) {
      if (neighbours.size < 2) {
        for (const n of neighbours) adjacency.get(n)?.delete(k);
        adjacency.delete(k);
        pruned = true;
      }
    }
  }

  const angle = (from: string, to: string) => {
    const a = nodes.get(from)!;
    const b = nodes.get(to)!;
    return Math.atan2(b[1] - a[1], b[0] - a[0]);
  };
  // Neighbours sorted by angle around each node.
  const sorted = new Map<string, string[]>();
  for (const [k, ns] of adjacency)
    sorted.set(
      k,
      [...ns].sort((x, y) => angle(k, x) - angle(k, y)),
    );

  const visited = new Set<string>();
  const faces: DetectedRoom[] = [];
  for (const [start, ns] of sorted) {
    for (const first of ns) {
      if (visited.has(`${start}>${first}`)) continue;
      const loop: string[] = [];
      let u = start;
      let v = first;
      let guard = 0;
      while (!visited.has(`${u}>${v}`) && guard++ < 10_000) {
        visited.add(`${u}>${v}`);
        loop.push(u);
        // At v, arriving from u: take the neighbour just before u in angular order (a clockwise turn).
        const around = sorted.get(v)!;
        const i = around.indexOf(u);
        const next = around[(i - 1 + around.length) % around.length]!;
        u = v;
        v = next;
      }
      const polygon = loop.map((k) => {
        const p = nodes.get(k)!;
        return [Math.round(p[0]), Math.round(p[1])] as PlanPoint;
      });
      const signed = signedPolygonAreaMm2(polygon);
      // With this traversal, bounded faces come out counter-clockwise (positive) in plan axes.
      if (signed > MIN_ROOM_AREA_MM2) faces.push({ polygon, areaMm2: signed });
    }
  }
  return faces.sort((x, y) => y.areaMm2 - x.areaMm2);
}

/** Centroid of a simple polygon (for labels and matching rooms across edits). */
export function polygonCentroid(polygon: readonly PlanPoint[]): [number, number] {
  let a = 0;
  let cx = 0;
  let cz = 0;
  for (let i = 0; i < polygon.length; i++) {
    const [x1, z1] = polygon[i]!;
    const [x2, z2] = polygon[(i + 1) % polygon.length]!;
    const f = x1 * z2 - x2 * z1;
    a += f;
    cx += (x1 + x2) * f;
    cz += (z1 + z2) * f;
  }
  if (a === 0) {
    const n = polygon.length || 1;
    return [polygon.reduce((s, p) => s + p[0], 0) / n, polygon.reduce((s, p) => s + p[1], 0) / n];
  }
  return [cx / (3 * a), cz / (3 * a)];
}

/** Ray-casting point-in-polygon test. */
export function pointInPolygon(
  point: readonly [number, number],
  polygon: readonly PlanPoint[],
): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, zi] = polygon[i]!;
    const [xj, zj] = polygon[j]!;
    if (
      zi > point[1] !== zj > point[1] &&
      point[0] < ((xj - xi) * (point[1] - zi)) / (zj - zi) + xi
    ) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * Carries room metadata (id, type, name, material) over to freshly detected polygons: a detected
 * room inherits the previous room whose centroid it contains. New rooms get `makeRoom`.
 */
export function syncRooms<R extends { id: string; polygon: PlanPoint[] }>(
  previous: readonly R[],
  detected: readonly DetectedRoom[],
  makeRoom: (polygon: PlanPoint[], index: number) => R,
): R[] {
  const used = new Set<string>();
  return detected.map((d, index) => {
    const match = previous.find(
      (r) => !used.has(r.id) && pointInPolygon(polygonCentroid(r.polygon), d.polygon),
    );
    if (match) {
      used.add(match.id);
      return { ...match, polygon: d.polygon };
    }
    return makeRoom(d.polygon, index);
  });
}
