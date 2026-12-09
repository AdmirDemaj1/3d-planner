"""AI designer evaluation (Sprint 10).

    uv run python evals/designer.py [--llm] [--out <json path>]

20 test rooms (living, bedroom, dining, office, kids, an L-shaped open plan; doors and windows on
different walls; some with the shopper's own items to keep; tight and generous budgets) are
designed with the demo catalog (apps/api/src/catalog/demo-catalog.json).

Acceptance (plan): for every room, 100 % of AI designs have no collisions or blocked doors (the
shared fit rules), every item is in stock, and the total is within the budget; median job time
under 60 s. Without --llm no API calls are made (deterministic agents); with --llm Claude writes
the brief and the explanations (costs a few cents per room).
"""

from __future__ import annotations

import argparse
import json
import random
import statistics
import sys
import time
from pathlib import Path
from typing import Any

import anthropic

from homecraft_ai.config import get_settings
from homecraft_ai.designer import fit
from homecraft_ai.designer.graph import design
from homecraft_ai.designer.llm import ClaudeDesignerLlm, DesignerLlm, NoLlm
from homecraft_ai.designer.models import DesignRequest

CATALOG = (
    Path(__file__).resolve().parents[3] / "apps" / "api" / "src" / "catalog" / "demo-catalog.json"
)
CATEGORY_PLACEMENT = {"lighting": "ceiling", "decoration": "on_surface"}
STYLES = [
    "scandinavian",
    "japandi",
    "industrial",
    "mid_century",
    "boho",
    "luxury",
    "minimalist",
    "modern",
]
REQUIRED = {
    "bedroom": "bed",
    "kids": "kids_bed",
    "dining": "dining_table",
    "office": "desk",
    "living": "sofa",
}


def candidates() -> list[dict[str, Any]]:
    out = []
    for p in json.loads(CATALOG.read_text()):
        out.append(
            {
                "variantId": p["slug"],
                "title": p["titleEn"],
                "category": p["category"],
                "placement": p.get("placement", CATEGORY_PLACEMENT.get(p["category"], "floor")),
                "widthMm": p["widthMm"],
                "depthMm": p["depthMm"],
                "heightMm": p["heightMm"],
                "priceMinor": p["priceAed"] * 100,
                "stock": p["stock"],
                "styleTags": p["styleTags"],
                "colours": p["colours"],
                "materials": p["materials"],
            }
        )
    return out


def room(i: int, rng: random.Random) -> dict[str, Any]:
    kinds = ["living", "bedroom", "dining", "office", "kids"]
    kind = kinds[i % len(kinds)]
    if i == 19:  # L-shaped open plan
        pts = [[0, 0], [7000, 0], [7000, 3200], [3500, 3200], [3500, 5600], [0, 5600]]
        kind = "living"
    else:
        sizes = {
            "living": (4200, 6500),
            "bedroom": (3000, 4500),
            "dining": (3200, 4500),
            "office": (2600, 3600),
            "kids": (2700, 3600),
        }
        lo, hi = sizes[kind]
        w, d = rng.randrange(lo, hi, 100), rng.randrange(lo, hi, 100)
        pts = [[0, 0], [w, 0], [w, d], [0, d]]
    walls = [
        {
            "id": f"w{k + 1}",
            "a": pts[k],
            "b": pts[(k + 1) % len(pts)],
            "thickness": rng.choice([100, 150, 200]),
        }
        for k in range(len(pts))
    ]
    openings = []
    door_wall = walls[rng.randrange(len(walls))]
    length = abs(door_wall["b"][0] - door_wall["a"][0]) + abs(door_wall["b"][1] - door_wall["a"][1])
    openings.append(
        {
            "id": "d1",
            "wallId": door_wall["id"],
            "type": "door",
            "offset": rng.randrange(200, max(300, length - 1100)),
            "width": 900,
            "height": 2100,
            "swing": rng.choice(["in-left", "in-right"]),
        }
    )
    win_wall = walls[(walls.index(door_wall) + 2) % len(walls)]
    wl = abs(win_wall["b"][0] - win_wall["a"][0]) + abs(win_wall["b"][1] - win_wall["a"][1])
    if wl > 2000:
        openings.append(
            {
                "id": "win1",
                "wallId": win_wall["id"],
                "type": "window",
                "offset": (wl - 1400) // 2,
                "width": 1400,
                "height": 1200,
                "sillHeight": 900,
            }
        )
    obstacles = []
    if i % 4 == 1:  # keep one of the shopper's own items in a corner
        obstacles.append(
            {
                "id": "own",
                "label": "Own cabinet",
                "pos": [400 + 50, 0, 300 + 50],
                "rotY": 0,
                "widthMm": 700,
                "depthMm": 500,
                "heightMm": 900,
            }
        )
    budget_max = rng.choice([800_000, 1_500_000, 2_500_000, 4_000_000])
    styles = rng.sample(STYLES, k=rng.choice([1, 2]))
    return {
        "room": {
            "id": f"room{i}",
            "type": kind,
            "polygon": pts,
            "ceilingHeight": rng.choice([2500, 2700, 3000]),
        },
        "walls": walls,
        "openings": openings,
        "obstacles": obstacles,
        "brief": {
            "roomUse": kind,
            "styles": styles,
            "colours": [],
            "mustHaves": [],
            "avoid": [],
            "budgetMinMinor": budget_max // 3,
            "budgetMaxMinor": budget_max,
            "notes": "",
        },
        "candidates": candidates(),
    }


def check(req: DesignRequest, result: Any) -> dict[str, Any]:
    by_id = {c.variant_id: c for c in req.candidates}
    floor = fit.Floor(
        req.room.ceiling_height,
        [fit.Wall(w.id, w.a, w.b, w.thickness) for w in req.walls],
        [
            fit.Opening(
                o.id, o.wall_id, o.type, o.offset, o.width, o.height, o.sill_height, o.swing
            )
            for o in req.openings
        ],
        [list(req.room.polygon)],
    )
    kept = [
        fit.Item(f"o{i}", o.pos, o.rot_y, o.width_mm, o.depth_mm, o.height_mm, o.placement)
        for i, o in enumerate(req.obstacles)
    ]
    out = {
        "collisions": 0,
        "out_of_stock": 0,
        "over_budget": 0,
        "required_missing": 0,
        "proposals": 0,
    }
    for p in result.proposals:
        out["proposals"] += 1
        items = [
            fit.Item(
                f"p{i}",
                it.pos,
                it.rot_y,
                by_id[it.variant_id].width_mm,
                by_id[it.variant_id].depth_mm,
                by_id[it.variant_id].height_mm,
                "ceiling" if it.kind == "pendant" else by_id[it.variant_id].placement,
                it.wall_id,
            )
            for i, it in enumerate(p.items)
        ]
        if [w for w in fit.check_fit(floor, items + kept) if w.item_id.startswith("p")]:
            out["collisions"] += 1
        counts: dict[str, int] = {}
        for it in p.items:
            counts[it.variant_id] = counts.get(it.variant_id, 0) + 1
        if any(by_id[v].stock < n for v, n in counts.items()):
            out["out_of_stock"] += 1
        if p.total_minor > req.brief.budget_max_minor:
            out["over_budget"] += 1
        need = REQUIRED.get(req.room.type)
        if need and need not in {it.kind for it in p.items}:
            out["required_missing"] += 1
    return out


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--rooms", type=int, default=20)
    parser.add_argument("--llm", action="store_true")
    parser.add_argument("--out", type=Path, default=Path("evals/results/designer.json"))
    args = parser.parse_args()
    rng = random.Random(5)
    settings = get_settings()
    totals = {
        "collisions": 0,
        "out_of_stock": 0,
        "over_budget": 0,
        "required_missing": 0,
        "proposals": 0,
    }
    times: list[float] = []
    costs: list[float] = []
    per_room = []
    for i in range(args.rooms):
        req = DesignRequest.model_validate(room(i, rng))
        llm: DesignerLlm = NoLlm()
        if args.llm and settings.anthropic_api_key:
            llm = ClaudeDesignerLlm(
                anthropic.Anthropic(api_key=settings.anthropic_api_key.get_secret_value()),
                settings.designer_llm_model,
            )
        t = time.monotonic()
        result = design(req, llm)
        times.append(time.monotonic() - t)
        if result.llm:
            costs.append(result.llm.cost_usd)
        c = check(req, result)
        for k in totals:
            totals[k] += c[k]
        per_room.append(
            {
                "room": req.room.id,
                "type": req.room.type,
                "items": [len(p.items) for p in result.proposals],
                "totalsAed": [p.total_minor // 100 for p in result.proposals],
                "budgetMaxAed": req.brief.budget_max_minor // 100,
                "seconds": round(times[-1], 1),
                **c,
            }
        )
    report = {
        "rooms": args.rooms,
        "llm": bool(args.llm and settings.anthropic_api_key),
        **totals,
        "median_seconds": round(statistics.median(times), 2),
        "max_seconds": round(max(times), 2),
        "median_cost_usd": round(statistics.median(costs), 4) if costs else None,
        "rooms_detail": per_room,
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps({k: v for k, v in report.items() if k != "rooms_detail"}, indent=2))
    ok = (
        all(
            totals[k] == 0
            for k in ("collisions", "out_of_stock", "over_budget", "required_missing")
        )
        and report["median_seconds"] < 60
    )
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
