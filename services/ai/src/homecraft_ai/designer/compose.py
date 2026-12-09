"""From picks to a validated proposal: blocks → solver → items → extras → fit check."""

from __future__ import annotations

import math
from collections.abc import Sequence

from . import fit
from .catalog import Pick
from .layout import Block, Layout, Placed, Spot, build_blocks
from .models import ObstacleIn


def _extras(
    layout: Layout,
    placed: list[Placed],
    spots: dict[str, Spot],
    blocks: dict[str, Block],
    later: Sequence[Pick],
) -> list[Placed]:
    out: list[Placed] = []
    anchors = {p.group: p for p in placed if p.anchor}
    ceiling = layout.room.ceiling_height
    for pick in later:
        c = pick.product
        if pick.kind == "rug":
            for group in ("sofa_group", "dining_group", "bed_group"):
                a = anchors.get(group)
                if not a:
                    continue
                x, _, z = a.pos
                if group == "sofa_group":
                    table = next(
                        (p for p in placed if p.group == group and p.pick.kind == "coffee_table"),
                        None,
                    )
                    if table:
                        x, z = (x + table.pos[0]) / 2, (z + table.pos[2]) / 2
                elif group == "bed_group":
                    r = math.radians(a.rot_y)
                    shift = a.pick.product.depth_mm * 0.3
                    x, z = x + math.sin(r) * shift, z + math.cos(r) * shift
                out.append(Placed(pick, (round(x), 0, round(z)), a.rot_y, None, group))
                break
        elif pick.kind == "pendant":
            table = anchors.get("dining_group")
            cx, cz = (table.pos[0], table.pos[2]) if table else layout.to_plan(layout.centroid)
            out.append(
                Placed(
                    pick, (round(cx), round(ceiling - c.height_mm), round(cz)), 0.0, None, "ceiling"
                )
            )
        elif pick.kind in ("mirror", "wall_art"):
            for group in ("bed_group", "sofa_group", "sideboard", "chest", "tv_unit"):
                spot = spots.get(group)
                block = blocks.get(group)
                a = anchors.get(group)
                if not spot or not block or not a or not spot.wall_id:
                    continue
                u = a.pick.product.width_mm / 2 + (block.width - a.pick.product.width_mm) / 2 * (
                    1 if group == "bed_group" else 0
                )
                px, pz = layout.to_plan(
                    (
                        spot.origin[0] + spot.t[0] * u + spot.n[0] * c.depth_mm / 2,
                        spot.origin[1] + spot.t[1] * u + spot.n[1] * c.depth_mm / 2,
                    )
                )
                y = min(max(a.pick.product.height_mm + 200, 1100), ceiling - c.height_mm - 100)
                candidate = Placed(
                    pick, (round(px), round(y), round(pz)), a.rot_y, spot.wall_id, "wall"
                )
                # Try the next anchor wall if this spot covers a window or a door.
                if fit.check_fit(layout.fit_floor, [_fit_item(0, candidate)]):
                    continue
                out.append(candidate)
                break
    return out


def _fit_item(i: int, p: Placed) -> fit.Item:
    c = p.pick.product
    return fit.Item(
        f"p{i}",
        p.pos,
        p.rot_y,
        c.width_mm,
        c.depth_mm,
        c.height_mm,
        c.placement if p.pick.kind not in ("pendant",) else "ceiling",
        p.wall_id,
    )


def validate(
    layout: Layout, placed: list[Placed], obstacles: Sequence[ObstacleIn]
) -> tuple[list[Placed], list[str]]:
    """Drops anything the shared fit rules reject (a failing anchor takes its group with it)."""
    dropped: list[str] = []
    obstacle_items = [
        fit.Item(f"o{i}", ob.pos, ob.rot_y, ob.width_mm, ob.depth_mm, ob.height_mm, ob.placement)
        for i, ob in enumerate(obstacles)
    ]
    current = list(placed)
    for _ in range(len(placed) + 1):
        items = [_fit_item(i, p) for i, p in enumerate(current)]
        bad = {
            w.item_id
            for w in fit.check_fit(layout.fit_floor, items + obstacle_items)
            if w.item_id.startswith("p")
        }
        if not bad:
            break
        bad_idx = {int(b[1:]) for b in bad}
        groups = {current[i].group for i in bad_idx if current[i].anchor}
        keep = []
        for i, p in enumerate(current):
            if i in bad_idx or (p.group in groups and p.group.endswith("_group")):
                dropped.append(p.pick.kind)
            else:
                keep.append(p)
        current = keep
    return current, dropped


def compose(
    layout: Layout, picks: Sequence[Pick], obstacles: Sequence[ObstacleIn], seconds: float = 4.0
) -> tuple[list[Placed], list[str]]:
    blocks, later = build_blocks(picks)
    spots, missing = layout.solve(blocks, seconds)
    by_name = {b.name: b for b in blocks}
    placed: list[Placed] = []
    for name, spot in spots.items():
        placed.extend(layout.place(by_name[name], spot))
    placed.extend(_extras(layout, placed, spots, by_name, later))
    placed, dropped = validate(layout, placed, obstacles)
    warnings = [f"no_space:{by_name[m].anchor.kind}" for m in missing] + [
        f"dropped:{k}" for k in dropped
    ]
    return placed, warnings
