"""Layout solver: places the chosen products so they fit (OR-Tools CP-SAT over candidate spots).

Furniture is placed as blocks: a bed with its nightstands, a sofa with its coffee table and side
table, a dining table with its chairs, a desk with its chair, and single pieces. Each block gets
candidate spots against every wall (back to the wall, facing into the room) or on a grid for
free-standing pieces. Spots that cross walls, door swings or walkways, the shopper's own items,
or windows (tall pieces) are removed up front. CP-SAT then picks at most one spot per block so
that no two blocks (including their front clearance) overlap, maximising priority and preferences.
The result is checked with the shared fit rules (fit.py ≡ packages/geometry); anything that still
fails is dropped, so a proposal never contains a collision or a blocked door.
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass, field

from ortools.sat.python import cp_model

from . import fit
from .catalog import Pick
from .models import ObstacleIn, OpeningIn, RoomIn, WallIn

Vec2 = tuple[float, float]
STEP = 100  # mm between candidate spots along a wall
GRID = 150  # mm between free-standing candidate spots

# Front clearance (mm) kept free in front of each block for use and walking.
FRONT = {
    "sofa_group": 450,
    "bed_group": 450,
    "dining_group": 0,
    "desk_group": 300,
    "tv_unit": 150,
    "sideboard": 350,
    "wardrobe": 650,
    "bookcase": 350,
    "chest": 450,
    "armchair": 300,
    "floor_lamp": 0,
    "plant": 0,
    "bench": 300,
}
CORNER = {"floor_lamp", "plant", "armchair"}
TALL_MM = 900  # taller pieces must not stand in front of a window


@dataclass
class Placed:
    pick: Pick
    pos: tuple[float, float, float]
    rot_y: float
    wall_id: str | None = None
    group: str = ""
    anchor: bool = False


@dataclass
class Block:
    name: str
    anchor: Pick
    members: dict[str, Pick]
    width: float  # along the wall (local u)
    depth: float  # out from the wall (local v)
    height: float
    front: float
    priority: int
    required: bool
    centre: bool = False


@dataclass
class Edge:
    a: Vec2
    b: Vec2
    wall: WallIn | None
    openings: list[tuple[float, float, OpeningIn]] = field(default_factory=list)  # (s0, s1, o)

    @property
    def length(self) -> float:
        return math.dist(self.a, self.b)


@dataclass
class Spot:
    rect: tuple[float, float, float, float]  # item block (x0, z0, x1, z1), local frame
    ext: tuple[float, float, float, float]  # with front clearance
    origin: Vec2  # back-left corner (u = 0, v = 0)
    t: Vec2  # along-wall unit vector (u)
    n: Vec2  # into-room unit vector (v)
    score: int
    wall_id: str | None = None


def _rot(p: Vec2, ang: float) -> Vec2:
    c, s = math.cos(ang), math.sin(ang)
    return (p[0] * c - p[1] * s, p[0] * s + p[1] * c)


def _rect_poly(r: tuple[float, float, float, float]) -> list[Vec2]:
    x0, z0, x1, z1 = r
    return [(x0, z0), (x1, z0), (x1, z1), (x0, z1)]


def _overlaps(r1: tuple[float, float, float, float], r2: tuple[float, float, float, float]) -> bool:
    return r1[0] < r2[2] - 2 and r2[0] < r1[2] - 2 and r1[1] < r2[3] - 2 and r2[1] < r1[3] - 2


class Layout:
    def __init__(
        self,
        room: RoomIn,
        walls: Sequence[WallIn],
        openings: Sequence[OpeningIn],
        obstacles: Sequence[ObstacleIn],
    ) -> None:
        self.room = room
        self.walls = list(walls)
        self.openings = list(openings)
        self.obstacles = list(obstacles)
        poly = room.polygon
        # Local frame: the longest edge along x.
        longest = max(range(len(poly)), key=lambda i: math.dist(poly[i], poly[(i + 1) % len(poly)]))
        a, b = poly[longest], poly[(longest + 1) % len(poly)]
        ang = math.atan2(b[1] - a[1], b[0] - a[0])
        self.theta = (
            round(ang / (math.pi / 2)) * (math.pi / 2) if abs(math.sin(4 * ang) / 4) < 1e-3 else ang
        )
        self.local_poly = [self.to_local(p) for p in poly]
        self.fit_floor = fit.Floor(
            room.ceiling_height,
            [fit.Wall(w.id, w.a, w.b, w.thickness) for w in walls],
            [
                fit.Opening(
                    o.id, o.wall_id, o.type, o.offset, o.width, o.height, o.sill_height, o.swing
                )
                for o in openings
            ],
            [list(poly)],
        )
        # Fixed no-go areas in the local frame: door swings and walkways, walls, obstacles.
        self.no_go: list[list[Vec2]] = []
        walls_by_id = {w.id: self.fit_floor.walls[i] for i, w in enumerate(walls)}
        for o in self.fit_floor.openings:
            if o.type != "door" or o.wall_id not in walls_by_id:
                continue
            w = walls_by_id[o.wall_id]
            swing = fit.door_swing_polygon(w, o)
            if swing:
                self.no_go.append([self.to_local(p) for p in swing])
            self.no_go.append([self.to_local(p) for p in fit.door_walkway(w, o)])
        self.wall_polys = [
            [self.to_local(p) for p in fit.wall_outline(w)] for w in self.fit_floor.walls
        ]
        self.obstacle_polys = [
            [
                self.to_local(p)
                for p in fit.item_footprint(ob.pos, ob.rot_y, ob.width_mm, ob.depth_mm)
            ]
            for ob in obstacles
            if ob.placement in ("floor", "outdoor") and ob.height_mm > fit.RUG_MAX_HEIGHT_MM
        ]
        self.edges = self._edges()
        xs = [p[0] for p in self.local_poly]
        zs = [p[1] for p in self.local_poly]
        self.bbox = (min(xs), min(zs), max(xs), max(zs))
        self.centroid = (sum(xs) / len(xs), sum(zs) / len(zs))

    # -- frames -----------------------------------------------------------------------------
    def to_local(self, p: Vec2) -> Vec2:
        return _rot(p, -self.theta)

    def to_plan(self, p: Vec2) -> Vec2:
        return _rot(p, self.theta)

    def _edges(self) -> list[Edge]:
        out: list[Edge] = []
        poly = self.room.polygon
        for i in range(len(poly)):
            pa, pb = poly[i], poly[(i + 1) % len(poly)]
            wall = None
            for w in self.walls:
                wa, wb = w.a, w.b
                length = math.dist(wa, wb) or 1
                dx, dz = (wb[0] - wa[0]) / length, (wb[1] - wa[1]) / length

                def dist(p: Vec2, wa: Vec2 = wa, dx: float = dx, dz: float = dz) -> float:
                    return abs((p[0] - wa[0]) * dz - (p[1] - wa[1]) * dx)

                if dist(pa) < 5 and dist(pb) < 5:
                    wall = w
                    break
            edge = Edge(self.to_local(pa), self.to_local(pb), wall)
            if wall is not None:
                wl = math.dist(wall.a, wall.b) or 1
                wdx, wdz = (wall.b[0] - wall.a[0]) / wl, (wall.b[1] - wall.a[1]) / wl
                start = (pa[0] - wall.a[0]) * wdx + (pa[1] - wall.a[1]) * wdz
                sign = 1 if ((pb[0] - pa[0]) * wdx + (pb[1] - pa[1]) * wdz) >= 0 else -1
                for o in self.openings:
                    if o.wall_id != wall.id:
                        continue
                    s0, s1 = sorted(
                        ((o.offset - start) * sign, (o.offset + o.width - start) * sign)
                    )
                    if s1 > 0 and s0 < edge.length:
                        edge.openings.append((s0, s1, o))
            out.append(edge)
        return out

    # -- validity ---------------------------------------------------------------------------
    def _inside(self, r: tuple[float, float, float, float]) -> bool:
        x0, z0, x1, z1 = r
        pts = [
            (x0 + 1, z0 + 1),
            (x1 - 1, z0 + 1),
            (x1 - 1, z1 - 1),
            (x0 + 1, z1 - 1),
            ((x0 + x1) / 2, (z0 + z1) / 2),
        ]
        if not all(fit.point_in_polygon(p, self.local_poly) for p in pts):
            return False
        # Concave rooms: no room edge may cut through the rectangle.
        for i, p in enumerate(self.local_poly):
            q = self.local_poly[(i + 1) % len(self.local_poly)]
            if fit.convex_overlap(_rect_poly((x0 + 1, z0 + 1, x1 - 1, z1 - 1)), [p, q, q, p]) > 0:
                return False
        return True

    def _clear(self, r: tuple[float, float, float, float], floor_item: bool) -> bool:
        poly = _rect_poly(r)
        if any(fit.convex_overlap(poly, w) > fit.TOUCH_TOLERANCE_MM for w in self.wall_polys):
            return False
        if floor_item and any(
            fit.convex_overlap(poly, g) > fit.TOUCH_TOLERANCE_MM for g in self.no_go
        ):
            return False
        return not any(
            fit.convex_overlap(poly, o) > fit.TOUCH_TOLERANCE_MM for o in self.obstacle_polys
        )

    # -- candidates -------------------------------------------------------------------------
    def wall_spots(self, block: Block) -> list[Spot]:
        spots: list[Spot] = []
        for edge in self.edges:
            ex, ez = edge.b[0] - edge.a[0], edge.b[1] - edge.a[1]
            length = edge.length
            if length < block.width or (abs(ex) > 1 and abs(ez) > 1):
                continue  # only axis-aligned walls
            t = (ex / length, ez / length)
            n = (-t[1], t[0])
            mid = ((edge.a[0] + edge.b[0]) / 2 + n[0] * 10, (edge.a[1] + edge.b[1]) / 2 + n[1] * 10)
            if not fit.point_in_polygon(mid, self.local_poly):
                n = (-n[0], -n[1])
            inset = (edge.wall.thickness / 2 if edge.wall else 50) + 1
            positions = sorted(
                {*range(0, int(length - block.width) + 1, STEP), int(length - block.width)}
            )
            has_door = any(o.type == "door" for _, _, o in edge.openings)
            has_window = any(o.type == "window" for _, _, o in edge.openings)
            for s in positions:
                origin = (edge.a[0] + t[0] * s + n[0] * inset, edge.a[1] + t[1] * s + n[1] * inset)
                far = (
                    origin[0] + t[0] * block.width + n[0] * block.depth,
                    origin[1] + t[1] * block.width + n[1] * block.depth,
                )
                far_ext = (far[0] + n[0] * block.front, far[1] + n[1] * block.front)
                rect = (
                    min(origin[0], far[0]),
                    min(origin[1], far[1]),
                    max(origin[0], far[0]),
                    max(origin[1], far[1]),
                )
                ext = (
                    min(origin[0], far_ext[0]),
                    min(origin[1], far_ext[1]),
                    max(origin[0], far_ext[0]),
                    max(origin[1], far_ext[1]),
                )
                if not self._inside(rect) or not self._inside(ext) or not self._clear(rect, True):
                    continue
                # Tall pieces must not stand in front of a window on their wall.
                span = (s, s + block.width)
                if block.height > TALL_MM and any(
                    o.type == "window"
                    and s0 < span[1]
                    and span[0] < s1
                    and block.height > (o.sill_height or 0)
                    for s0, s1, o in edge.openings
                ):
                    continue
                spots.append(
                    Spot(
                        rect,
                        ext,
                        origin,
                        t,
                        n,
                        self._prefer(block, edge, s, length, has_door, has_window),
                        edge.wall.id if edge.wall else None,
                    )
                )
        return spots

    def centre_spots(self, block: Block) -> list[Spot]:
        spots: list[Spot] = []
        x0, z0, x1, z1 = self.bbox
        for w, d, t, n in (
            (block.width, block.depth, (1.0, 0.0), (0.0, 1.0)),
            (block.depth, block.width, (0.0, 1.0), (1.0, 0.0)),
        ):
            x = x0 + 150.0
            while x + w <= x1 - 150:
                z = z0 + 150.0
                while z + d <= z1 - 150:
                    rect = (x, z, x + w, z + d)
                    if self._inside(rect) and self._clear(rect, True):
                        cx, cz = x + w / 2, z + d / 2
                        score = -int(math.dist((cx, cz), self.centroid) / 10)
                        # Origin/axes so that u runs along the block width.
                        origin = (x, z) if t == (1.0, 0.0) else (x + w, z)
                        axis_n = n if t == (1.0, 0.0) else (-1.0, 0.0)
                        spots.append(Spot(rect, rect, origin, t, axis_n, score))
                    z += GRID
                x += GRID
        return spots

    @staticmethod
    def _prefer(block: Block, edge: Edge, s: float, length: float, door: bool, window: bool) -> int:
        centred = -abs(s + block.width / 2 - length / 2) / 20
        to_corner = min(s, length - s - block.width)
        name = block.name
        if name == "sofa_group":
            return int(centred + length / 20 - (400 if door else 0))
        if name == "bed_group":
            return int(centred - (300 if door else 0) - (150 if window else 0))
        if name == "desk_group":
            return int(centred / 2 + (300 if window else 0) - (200 if door else 0))
        if name in ("wardrobe", "bookcase", "chest"):
            return int(200 - to_corner / 10 - (300 if window else 0))
        if name in CORNER:
            return int(300 - to_corner / 5)
        if name == "tv_unit":
            return int(centred + (100 if not window else 0))
        return int(centred)

    # -- solve ------------------------------------------------------------------------------
    def solve(
        self, blocks: Sequence[Block], seconds: float = 4.0
    ) -> tuple[dict[str, Spot], list[str]]:
        model = cp_model.CpModel()
        chosen: dict[str, list[tuple[cp_model.IntVar, Spot]]] = {}
        xs, zs = [], []
        objective = []
        for b in blocks:
            spots = self.centre_spots(b) if b.centre else self.wall_spots(b)
            # Keep the solver quick: the best-scored spots only.
            spots = sorted(spots, key=lambda s: -s.score)[:160]
            vars_ = []
            for i, spot in enumerate(spots):
                v = model.new_bool_var(f"{b.name}_{i}")
                e = spot.ext
                xs.append(
                    model.new_optional_fixed_size_interval_var(
                        int(e[0]), int(e[2] - e[0]), v, f"x_{b.name}_{i}"
                    )
                )
                zs.append(
                    model.new_optional_fixed_size_interval_var(
                        int(e[1]), int(e[3] - e[1]), v, f"z_{b.name}_{i}"
                    )
                )
                weight = (100_000 if b.required else 0) + 1000 * b.priority + spot.score
                objective.append(weight * v)
                vars_.append((v, spot))
            if vars_:
                model.add_at_most_one(v for v, _ in vars_)
            chosen[b.name] = vars_
        model.add_no_overlap_2d(xs, zs)
        model.maximize(sum(objective))
        solver = cp_model.CpSolver()
        solver.parameters.max_time_in_seconds = seconds
        solver.parameters.num_workers = 8
        solver.parameters.random_seed = 7
        status = solver.solve(model)
        result: dict[str, Spot] = {}
        missing: list[str] = []
        if status in (cp_model.OPTIMAL, cp_model.FEASIBLE):
            for b in blocks:
                found = next((s for v, s in chosen[b.name] if solver.value(v)), None)
                if found:
                    result[b.name] = found
                else:
                    missing.append(b.name)
        else:
            missing = [b.name for b in blocks]
        return result, missing

    # -- expand blocks into items ------------------------------------------------------------
    def place(self, block: Block, spot: Spot) -> list[Placed]:
        def at(u: float, v: float) -> Vec2:
            o, t, n = spot.origin, spot.t, spot.n
            return (o[0] + t[0] * u + n[0] * v, o[1] + t[1] * u + n[1] * v)

        out: list[Placed] = []

        def put(
            pick: Pick, u: float, v: float, face: Vec2 | None = None, anchor: bool = False
        ) -> None:
            """Places at block coords (u, v), facing `face` (local direction; default: into the
            room). rotY 0 faces +Z, so rotY = atan2(face.x, face.z) in plan coordinates."""
            px, pz = self.to_plan(at(u, v))
            fx, fz = _rot(face or spot.n, self.theta)
            rot = math.degrees(math.atan2(fx, fz)) % 360
            out.append(
                Placed(pick, (round(px), 0, round(pz)), round(rot, 2), None, block.name, anchor)
            )

        def towards(u: float, v: float, cu: float, cv: float) -> Vec2:
            p, c = at(u, v), at(cu, cv)
            return (c[0] - p[0], c[1] - p[1])

        a = block.anchor.product
        m = block.members
        if block.name == "sofa_group":
            put(block.anchor, a.width_mm / 2, a.depth_mm / 2, anchor=True)
            if "coffee_table" in m:
                c = m["coffee_table"].product
                put(m["coffee_table"], a.width_mm / 2, a.depth_mm + 350 + c.depth_mm / 2)
            if "side_table" in m:
                s = m["side_table"].product
                put(m["side_table"], a.width_mm + 50 + s.width_mm / 2, s.depth_mm / 2)
        elif block.name == "bed_group":
            ns = m.get("nightstand")
            nw = ns.product.width_mm + 50 if ns else 0
            put(block.anchor, nw + a.width_mm / 2, a.depth_mm / 2, anchor=True)
            if ns:
                put(ns, ns.product.width_mm / 2, ns.product.depth_mm / 2)
                if ns.slot.count >= 2:
                    put(ns, nw + a.width_mm + 50 + ns.product.width_mm / 2, ns.product.depth_mm / 2)
        elif block.name == "desk_group":
            put(block.anchor, a.width_mm / 2, a.depth_mm / 2, anchor=True)
            if "desk_chair" in m:
                ch = m["desk_chair"].product
                put(
                    m["desk_chair"],
                    a.width_mm / 2,
                    a.depth_mm + 10 + ch.depth_mm / 2,
                    face=(-spot.n[0], -spot.n[1]),
                )
        elif block.name == "dining_group":
            # Table in the middle of the block; chairs on its long sides facing it.
            put(block.anchor, block.width / 2, block.depth / 2, anchor=True)
            chairs = m.get("dining_chair")
            if chairs:
                n = chairs.slot.count
                c = chairs.product
                round_table = abs(a.width_mm - a.depth_mm) < 50
                if round_table:
                    r = a.width_mm / 2 + c.depth_mm / 2 + 50
                    cu, cv = block.width / 2, block.depth / 2
                    for k, (du, dv) in enumerate(((0, -r), (0, r), (-r, 0), (r, 0))):
                        if k < n:
                            put(chairs, cu + du, cv + dv, face=towards(cu + du, cv + dv, cu, cv))
                else:
                    per_side = (n + 1) // 2
                    gap = a.width_mm / per_side
                    for k in range(n):
                        side = -1 if k < per_side else 1
                        idx = k if k < per_side else k - per_side
                        u = block.width / 2 - a.width_mm / 2 + gap * (idx + 0.5)
                        v = block.depth / 2 + side * (a.depth_mm / 2 + c.depth_mm / 2 + 50)
                        put(chairs, u, v, face=towards(u, v, u, block.depth / 2))
        else:
            put(block.anchor, a.width_mm / 2, a.depth_mm / 2, anchor=True)
        for p in out:
            p.wall_id = None
        return out


def build_blocks(picks: Sequence[Pick]) -> tuple[list[Block], list[Pick]]:
    """Groups picks into blocks; returns the blocks and the picks placed separately later
    (rugs, pendants, wall decor)."""
    by_kind = {p.kind: p for p in picks}
    blocks: list[Block] = []
    later: list[Pick] = []
    used: set[str] = set()

    def member(kind: str) -> Pick | None:
        p = by_kind.get(kind)
        if p:
            used.add(kind)
        return p

    for kind, p in by_kind.items():
        if kind in ("sofa",):
            ms = {k: v for k in ("coffee_table", "side_table") if (v := member(k))}
            w = p.product.width_mm + (
                ms["side_table"].product.width_mm + 50 if "side_table" in ms else 0
            )
            d = p.product.depth_mm + (
                350 + ms["coffee_table"].product.depth_mm if "coffee_table" in ms else 0
            )
            h = max([p.product.height_mm, *[x.product.height_mm for x in ms.values()]])
            blocks.append(
                Block(
                    "sofa_group",
                    p,
                    ms,
                    w,
                    d,
                    h,
                    FRONT["sofa_group"],
                    p.slot.priority,
                    p.slot.required,
                )
            )
        elif kind in ("bed", "kids_bed"):
            ns = member("nightstand")
            nw = (ns.product.width_mm + 50) * min(ns.slot.count, 2) if ns else 0
            w = p.product.width_mm + nw
            blocks.append(
                Block(
                    "bed_group",
                    p,
                    {"nightstand": ns} if ns else {},
                    w,
                    p.product.depth_mm,
                    p.product.height_mm,
                    FRONT["bed_group"],
                    p.slot.priority,
                    p.slot.required,
                )
            )
        elif kind == "dining_table":
            ch = member("dining_chair")
            t = p.product
            if ch and abs(t.width_mm - t.depth_mm) < 50:
                extra = 2 * (ch.product.depth_mm + 300)
                w, d = t.width_mm + extra, t.depth_mm + extra
            elif ch:
                w, d = t.width_mm + 600, t.depth_mm + 2 * (ch.product.depth_mm + 300)
                # Six chairs need a table long enough for three a side.
                if ch.slot.count > 4 and t.width_mm < 1600:
                    ch.slot.count = 4
            else:
                w, d = t.width_mm + 600, t.depth_mm + 600
            blocks.append(
                Block(
                    "dining_group",
                    p,
                    {"dining_chair": ch} if ch else {},
                    w,
                    d,
                    t.height_mm,
                    0,
                    p.slot.priority,
                    p.slot.required,
                    centre=True,
                )
            )
        elif kind in ("desk", "kids_desk"):
            ch = member("desk_chair")
            d = p.product.depth_mm + (ch.product.depth_mm + 10 if ch else 0)
            blocks.append(
                Block(
                    "desk_group",
                    p,
                    {"desk_chair": ch} if ch else {},
                    p.product.width_mm,
                    d,
                    p.product.height_mm,
                    FRONT["desk_group"],
                    p.slot.priority,
                    p.slot.required,
                )
            )
    for kind, p in by_kind.items():
        if kind in ("sofa", "bed", "kids_bed", "dining_table", "desk", "kids_desk") or kind in used:
            continue
        if kind in ("rug", "pendant", "mirror", "wall_art"):
            later.append(p)
            continue
        if kind in ("coffee_table", "side_table", "nightstand", "dining_chair", "desk_chair"):
            continue  # members without their anchor are left out
        blocks.append(
            Block(
                kind,
                p,
                {},
                p.product.width_mm,
                p.product.depth_mm,
                p.product.height_mm,
                FRONT.get(kind, 300),
                p.slot.priority,
                p.slot.required,
            )
        )
    return blocks, later
