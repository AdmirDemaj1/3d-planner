"""The assistant's working copy of a design and the tools that change it.

Claude only calls these tools; they decide products (from the request's catalog), positions (the
designer's layout engine and the shared fit rules) and prices. The result is a diff against the
original design that the shopper previews and accepts (rule 5); nothing is saved here.
"""

from __future__ import annotations

import copy
import math
from dataclasses import dataclass, field
from typing import Literal

from pydantic import Field

from ..designer import fit
from ..designer.catalog import Pick
from ..designer.kinds import kind_of
from ..designer.layout import FRONT, Block, Layout
from ..designer.models import Camel, CandidateIn, ObstacleIn, OpeningIn, RoomIn, WallIn
from ..designer.templates import Slot

MAX_OPS = 12


def placement_of(c: CandidateIn) -> fit.Placement:
    """Kind beats the category default: pendants hang, floor lamps stand (both are lighting)."""
    kind = kind_of(c)
    if kind == "pendant":
        return "ceiling"
    if kind == "floor_lamp":
        return "floor"
    return c.placement


class ItemIn(Camel):
    id: str
    variant_id: str | None = None
    custom_name: str | None = None
    title: str
    pos: tuple[float, float, float]
    rot_y: float
    wall_id: str | None = None
    locked: bool = False
    width_mm: int
    depth_mm: int
    height_mm: int
    placement: Literal["floor", "wall", "ceiling", "on_surface", "outdoor"] = "floor"
    price_minor: int | None = None
    colours: list[str] = Field(default_factory=list)
    style_tags: list[str] = Field(default_factory=list)


class RoomSummary(Camel):
    id: str
    type: str
    name: str | None = None
    polygon: list[tuple[float, float]]
    style_summary: str | None = None


class SceneIn(Camel):
    ceiling_height: float
    walls: list[WallIn]
    openings: list[OpeningIn]
    rooms: list[RoomSummary]
    items: list[ItemIn]


class Turn(Camel):
    role: Literal["user", "assistant"]
    text: str = Field(max_length=4000)


class SelectionIn(Camel):
    kind: Literal["item", "room"]
    id: str


class AssistantRequest(Camel):
    scene: SceneIn
    selection: SelectionIn | None = None
    message: str = Field(min_length=1, max_length=1000)
    history: list[Turn] = Field(default_factory=list, max_length=20)
    budget_max_minor: int | None = None
    candidates: list[CandidateIn] = Field(max_length=2000)


class Op(Camel):
    op: Literal["add", "remove", "replace", "move"]
    item_id: str
    variant_id: str | None = None
    pos: tuple[int, int, int] | None = None
    rot_y: float | None = None
    wall_id: str | None = None
    title: str = ""
    price_minor: int | None = None


class AssistantResult(Camel):
    reply: str
    ops: list[Op]
    notes: list[str] = Field(default_factory=list)


@dataclass
class State:
    item: ItemIn
    kind: str | None
    origin: Literal["existing", "new"]


@dataclass
class Workspace:
    request: AssistantRequest
    items: dict[str, State] = field(default_factory=dict)
    original: dict[str, ItemIn] = field(default_factory=dict)
    notes: list[str] = field(default_factory=list)
    counter: int = 0

    def __post_init__(self) -> None:
        self.by_variant = {c.variant_id: c for c in self.request.candidates}
        for it in self.request.scene.items:
            kind = None
            if it.variant_id and it.variant_id in self.by_variant:
                kind = kind_of(self.by_variant[it.variant_id])
            self.items[it.id] = State(copy.deepcopy(it), kind, "existing")
            self.original[it.id] = it
        s = self.request.scene
        self.floor = fit.Floor(
            s.ceiling_height,
            [fit.Wall(w.id, w.a, w.b, w.thickness) for w in s.walls],
            [
                fit.Opening(
                    o.id, o.wall_id, o.type, o.offset, o.width, o.height, o.sill_height, o.swing
                )
                for o in s.openings
            ],
            [list(r.polygon) for r in s.rooms],
        )

    # ---------------------------------------------------------------- reading
    def room_of(self, x: float, z: float) -> RoomSummary | None:
        for r in self.request.scene.rooms:
            if fit.point_in_polygon((x, z), r.polygon):
                return r
        return None

    def total_minor(self) -> int:
        return sum(s.item.price_minor or 0 for s in self.items.values())

    def describe(self) -> dict[str, object]:
        rooms = []
        for r in self.request.scene.rooms:
            xs = [p[0] for p in r.polygon]
            zs = [p[1] for p in r.polygon]
            rooms.append(
                {
                    "id": r.id,
                    "type": r.type,
                    "name": r.name,
                    "sizeM": [
                        round((max(xs) - min(xs)) / 1000, 2),
                        round((max(zs) - min(zs)) / 1000, 2),
                    ],
                    "style": r.style_summary,
                }
            )
        items = []
        for s in self.items.values():
            it = s.item
            room = self.room_of(it.pos[0], it.pos[2])
            items.append(
                {
                    "id": it.id,
                    "title": it.custom_name or it.title,
                    "kind": s.kind,
                    "room": room.id if room else None,
                    "priceAed": (it.price_minor or 0) / 100 if not it.custom_name else None,
                    "sizeCm": [it.width_mm // 10, it.depth_mm // 10, it.height_mm // 10],
                    "colours": it.colours,
                    "locked": it.locked,
                    "ownItem": bool(it.custom_name),
                }
            )
        return {
            "rooms": rooms,
            "items": items,
            "totalAed": self.total_minor() / 100,
            "budgetAed": self.request.budget_max_minor / 100
            if self.request.budget_max_minor
            else None,
            "selection": self.request.selection.model_dump(by_alias=True)
            if self.request.selection
            else None,
        }

    def search(
        self,
        kind: str | None = None,
        text: str | None = None,
        colour: str | None = None,
        style: str | None = None,
        min_price_aed: float | None = None,
        max_price_aed: float | None = None,
        max_width_mm: int | None = None,
        limit: int = 8,
    ) -> list[dict[str, object]]:
        words = [w for w in (text or "").lower().split() if len(w) > 2]
        out = []
        for c in self.request.candidates:
            k = kind_of(c)
            if kind and k != kind:
                continue
            hay = " ".join([c.title, *c.colours, *c.materials, *c.style_tags]).lower()
            if words and not all(w in hay for w in words):
                continue
            if colour and colour.lower() not in " ".join([*c.colours, *c.materials]).lower():
                continue
            if style and style.lower().replace(" ", "_") not in c.style_tags:
                continue
            price = c.price_minor / 100
            if min_price_aed is not None and price < min_price_aed:
                continue
            if max_price_aed is not None and price > max_price_aed:
                continue
            if max_width_mm is not None and c.width_mm > max_width_mm:
                continue
            out.append(c)
        out.sort(key=lambda c: c.price_minor)
        return [
            {
                "variantId": c.variant_id,
                "title": c.title,
                "kind": kind_of(c),
                "priceAed": c.price_minor / 100,
                "colours": c.colours,
                "materials": c.materials,
                "styles": c.style_tags,
                "sizeCm": [c.width_mm // 10, c.depth_mm // 10, c.height_mm // 10],
                "stock": c.stock,
            }
            for c in out[: max(1, min(limit, 15))]
        ]

    # ---------------------------------------------------------------- changing
    def _changes(self) -> int:
        return len(self.diff())

    def _guard(self, item_id: str | None = None) -> str | None:
        if self._changes() >= MAX_OPS:
            return "Too many changes in one request; ask the shopper to confirm these first."
        if item_id is not None:
            s = self.items.get(item_id)
            if s is None:
                return f"No item with id {item_id}."
            if s.item.locked:
                return "That item is locked by the shopper; leave it as it is."
        return None

    def _fit_ok(self, item: ItemIn) -> list[str]:
        others = [
            fit.Item(
                s.item.id,
                s.item.pos,
                s.item.rot_y,
                s.item.width_mm,
                s.item.depth_mm,
                s.item.height_mm,
                s.item.placement,
                s.item.wall_id,
            )
            for s in self.items.values()
            if s.item.id != item.id
        ]
        me = fit.Item(
            item.id,
            item.pos,
            item.rot_y,
            item.width_mm,
            item.depth_mm,
            item.height_mm,
            item.placement,
            item.wall_id,
        )
        return sorted(
            {w.code for w in fit.check_fit(self.floor, [me, *others]) if w.item_id == item.id}
        )

    def _target(self, near: str | None, room: RoomSummary) -> tuple[float, float]:
        xs = [p[0] for p in room.polygon]
        zs = [p[1] for p in room.polygon]
        centre = ((min(xs) + max(xs)) / 2, (min(zs) + max(zs)) / 2)
        if not near or near == "centre":
            return centre
        if near in self.items:
            p = self.items[near].item.pos
            return (p[0], p[2])
        walls = {w.id: w for w in self.floor.walls}
        if near in walls:
            w = walls[near]
            return ((w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2)
        if near in ("window", "door"):
            best = None
            for o in self.floor.openings:
                if o.type != near or o.wall_id not in walls:
                    continue
                # The window or door of this room is the one nearest its centre.
                mid = fit.point_along_wall(walls[o.wall_id], o.offset + o.width / 2)
                d = math.dist(mid, centre)
                if best is None or d < best[0]:
                    best = (d, mid)
            if best:
                return best[1]
        return centre

    def _room_for(self, room_id: str | None, near: str | None) -> RoomSummary | None:
        rooms = self.request.scene.rooms
        if room_id:
            return next((r for r in rooms if r.id == room_id), None)
        if near and near in self.items:
            p = self.items[near].item.pos
            return self.room_of(p[0], p[2])
        sel = self.request.selection
        if sel and sel.kind == "room":
            return next((r for r in rooms if r.id == sel.id), None)
        if sel and sel.kind == "item" and sel.id in self.items:
            p = self.items[sel.id].item.pos
            return self.room_of(p[0], p[2])
        if not rooms:
            return None

        def area(r: RoomSummary) -> float:
            return (
                abs(
                    sum(
                        a[0] * b[1] - b[0] * a[1]
                        for a, b in zip(r.polygon, [*r.polygon[1:], r.polygon[0]], strict=True)
                    )
                )
                / 2
            )

        return max(rooms, key=area)

    def _place(
        self, c: CandidateIn, near: str | None, room: RoomSummary, ignore: str | None
    ) -> ItemIn | str:
        kind = kind_of(c) or "item"
        obstacles = [
            ObstacleIn(
                id=s.item.id,
                label=s.item.title,
                pos=s.item.pos,
                rot_y=s.item.rot_y,
                width_mm=s.item.width_mm,
                depth_mm=s.item.depth_mm,
                height_mm=s.item.height_mm,
                placement=s.item.placement,
            )
            for s in self.items.values()
            if s.item.id != ignore
        ]
        layout = Layout(
            RoomIn(
                id=room.id,
                type=room.type,
                polygon=room.polygon,
                ceiling_height=self.floor.ceiling_height,
            ),
            self.request.scene.walls,
            self.request.scene.openings,
            obstacles,
        )
        target = self._target(near, room)
        temp = ignore or self._new_id()
        if placement_of(c) == "ceiling":
            pos = (
                round(target[0]),
                round(self.floor.ceiling_height - c.height_mm),
                round(target[1]),
            )
            item = self._item(temp, c, pos, 0.0, None)
            return item if not self._fit_ok(item) else "No free spot on the ceiling there."
        if placement_of(c) == "wall" or kind in ("mirror", "wall_art"):
            best: tuple[float, ItemIn] | None = None
            for w in self.floor.walls:
                length = fit.wall_length(w)
                for k in range(1, 20):
                    along = length * k / 20
                    # Back flush with the wall's room-side face, facing into the room.
                    dx, dz = fit.wall_direction(w)
                    nx, nz = -dz, dx
                    p = fit.point_along_wall(w, along)
                    cx = sum(q[0] for q in room.polygon) / len(room.polygon)
                    cz = sum(q[1] for q in room.polygon) / len(room.polygon)
                    if (cx - p[0]) * nx + (cz - p[1]) * nz < 0:
                        nx, nz = -nx, -nz
                    off = w.thickness / 2 + c.depth_mm / 2
                    x, z = p[0] + nx * off, p[1] + nz * off
                    rot = (math.degrees(math.atan2(nx, nz)) + 360) % 360
                    if not fit.point_in_polygon((x, z), room.polygon):
                        continue
                    item = self._item(temp, c, (round(x), 1200, round(z)), round(rot, 2), w.id)
                    if self._fit_ok(item):
                        continue
                    d = math.dist((x, z), target)
                    if best is None or d < best[0]:
                        best = (d, item)
            return best[1] if best else "No free wall space for it in that room."
        if kind == "rug" and c.height_mm <= fit.RUG_MAX_HEIGHT_MM:
            return self._place_rug(c, room, target, temp)
        slot = Slot(kind, 1, True, 5)
        block = Block(
            kind,
            Pick(slot, c, kind),
            {},
            c.width_mm,
            c.depth_mm,
            c.height_mm,
            FRONT.get(kind, 300),
            5,
            True,
            centre=kind in ("dining_table", "rug"),
        )
        spots = layout.centre_spots(block) if block.centre else layout.wall_spots(block)
        ranked = sorted(
            spots,
            key=lambda s: math.dist(
                layout.to_plan(((s.rect[0] + s.rect[2]) / 2, (s.rect[1] + s.rect[3]) / 2)), target
            ),
        )
        for spot in ranked[:60]:
            placed = layout.place(block, spot)[0]
            item = self._item(temp, c, placed.pos, placed.rot_y, None)
            if not self._fit_ok(item):
                return item
        return (
            "There is no free space for it there without blocking a door or overlapping something."
        )

    def _place_rug(
        self, c: CandidateIn, room: RoomSummary, target: tuple[float, float], temp: str
    ) -> ItemIn | str:
        """Rugs may lie under furniture: try a grid of spots inside the room, nearest first."""
        xs = [p[0] for p in room.polygon]
        zs = [p[1] for p in room.polygon]
        step = 100
        spots = [
            (x, z)
            for x in range(int(min(xs)) + step, int(max(xs)), step)
            for z in range(int(min(zs)) + step, int(max(zs)), step)
        ]
        spots.sort(key=lambda p: math.dist(p, target))
        for x, z in spots[:400]:
            for rot in (0.0, 90.0):
                item = self._item(temp, c, (x, 0, z), rot, None)
                corners = fit.item_footprint(item.pos, rot, c.width_mm, c.depth_mm)
                if all(fit.point_in_polygon(q, room.polygon) for q in corners) and not self._fit_ok(
                    item
                ):
                    return item
        return "The rug is larger than the free floor in that room."

    def _new_id(self) -> str:
        self.counter += 1
        return f"new{self.counter}"

    def _item(
        self,
        item_id: str,
        c: CandidateIn,
        pos: tuple[float, float, float],
        rot: float,
        wall_id: str | None,
    ) -> ItemIn:
        placement = placement_of(c)
        return ItemIn(
            id=item_id,
            variant_id=c.variant_id,
            title=c.title,
            pos=(round(pos[0]), round(pos[1]), round(pos[2])),
            rot_y=rot % 360,
            wall_id=wall_id,
            width_mm=c.width_mm,
            depth_mm=c.depth_mm,
            height_mm=c.height_mm,
            placement=placement,
            price_minor=c.price_minor,
            colours=c.colours,
            style_tags=c.style_tags,
        )

    def add(
        self, variant_id: str, near: str | None = None, room_id: str | None = None
    ) -> dict[str, object]:
        if err := self._guard():
            return {"ok": False, "error": err}
        c = self.by_variant.get(variant_id)
        if not c:
            return {"ok": False, "error": "Unknown product id; use search_products first."}
        room = self._room_for(room_id, near)
        if not room:
            return {"ok": False, "error": "No room to place it in."}
        placed = self._place(c, near, room, None)
        if isinstance(placed, str):
            return {"ok": False, "error": placed}
        self.items[placed.id] = State(placed, kind_of(c), "new")
        return {
            "ok": True,
            "itemId": placed.id,
            "room": room.id,
            "title": c.title,
            "priceAed": c.price_minor / 100,
        }

    def replace(self, item_id: str, variant_id: str) -> dict[str, object]:
        if err := self._guard(item_id):
            return {"ok": False, "error": err}
        c = self.by_variant.get(variant_id)
        if not c:
            return {"ok": False, "error": "Unknown product id; use search_products first."}
        old = self.items[item_id].item
        if old.custom_name:
            return {
                "ok": False,
                "error": "That is the shopper's own item; it cannot be replaced, only kept.",
            }
        candidate = self._item(item_id, c, old.pos, old.rot_y, old.wall_id)
        # Keep the back against the same wall when the depth changes.
        if placement_of(c) in ("floor", "outdoor") and c.depth_mm != old.depth_mm:
            r = math.radians(old.rot_y)
            shift = (c.depth_mm - old.depth_mm) / 2
            candidate = candidate.model_copy(
                update={
                    "pos": (
                        round(old.pos[0] + math.sin(r) * shift),
                        old.pos[1],
                        round(old.pos[2] + math.cos(r) * shift),
                    )
                }
            )
        if self._fit_ok(candidate):
            room = self.room_of(old.pos[0], old.pos[2])
            placed = self._place(c, item_id, room, item_id) if room else "No room."
            if isinstance(placed, str):
                return {
                    "ok": False,
                    "error": f"The new piece does not fit where the old one was: {placed}",
                }
            candidate = placed
        self.items[item_id] = State(candidate, kind_of(c), self.items[item_id].origin)
        return {
            "ok": True,
            "itemId": item_id,
            "title": c.title,
            "priceAed": c.price_minor / 100,
            "wasAed": (old.price_minor or 0) / 100,
        }

    def remove(self, item_id: str) -> dict[str, object]:
        if err := self._guard(item_id):
            return {"ok": False, "error": err}
        del self.items[item_id]
        return {"ok": True}

    def move(
        self, item_id: str, near: str | None = None, room_id: str | None = None
    ) -> dict[str, object]:
        if err := self._guard(item_id):
            return {"ok": False, "error": err}
        s = self.items[item_id]
        if not s.item.variant_id or s.item.variant_id not in self.by_variant:
            return {
                "ok": False,
                "error": "This item cannot be moved by the assistant; drag it in the editor.",
            }
        room = self._room_for(room_id, near) or self.room_of(s.item.pos[0], s.item.pos[2])
        if not room:
            return {"ok": False, "error": "No room."}
        placed = self._place(self.by_variant[s.item.variant_id], near, room, item_id)
        if isinstance(placed, str):
            return {"ok": False, "error": placed}
        self.items[item_id] = State(placed, s.kind, s.origin)
        return {"ok": True, "itemId": item_id}

    # ---------------------------------------------------------------- result
    def diff(self) -> list[Op]:
        ops: list[Op] = []
        for item_id, old in self.original.items():
            now = self.items.get(item_id)
            if now is None:
                ops.append(Op(op="remove", item_id=item_id, title=old.custom_name or old.title))
                continue
            it = now.item
            pos = (int(it.pos[0]), int(it.pos[1]), int(it.pos[2]))
            if it.variant_id != old.variant_id:
                ops.append(
                    Op(
                        op="replace",
                        item_id=item_id,
                        variant_id=it.variant_id,
                        pos=pos,
                        rot_y=it.rot_y,
                        wall_id=it.wall_id,
                        title=it.title,
                        price_minor=it.price_minor,
                    )
                )
            elif tuple(it.pos) != tuple(old.pos) or it.rot_y != old.rot_y:
                ops.append(
                    Op(
                        op="move",
                        item_id=item_id,
                        pos=pos,
                        rot_y=it.rot_y,
                        wall_id=it.wall_id,
                        title=it.title,
                    )
                )
        for s in self.items.values():
            if s.origin == "new":
                it = s.item
                ops.append(
                    Op(
                        op="add",
                        item_id=it.id,
                        variant_id=it.variant_id,
                        pos=(int(it.pos[0]), int(it.pos[1]), int(it.pos[2])),
                        rot_y=it.rot_y,
                        wall_id=it.wall_id,
                        title=it.title,
                        price_minor=it.price_minor,
                    )
                )
        return ops
