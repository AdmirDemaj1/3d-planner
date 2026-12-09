"""The Designer agent graph (LangGraph).

brief → plan → select → layout → critic ─┬─> explain → END
                ↑                         │
                └────── retry (≤ 2) ──────┘

- brief: the Brief agent (Claude when available) turns the shopper's answers into a structured
  brief; otherwise the answers are used as they are.
- plan: the Planner picks the slots for the room type, size, must-haves and things to avoid.
- select: the Catalog agent picks real, in-stock products per tier (budget, balanced, premium)
  and the budget optimiser swaps or drops pieces to land each tier inside the budget.
- layout: the solver places them; anything the shared fit rules reject is dropped.
- critic: checks the rules (required pieces placed, fits, stock, budget). A required piece that
  found no space is excluded and the tier is retried, so a smaller alternative is chosen.
- explain: Claude writes the rationale and the "why this item" reasons (templated without it).
"""

from __future__ import annotations

import itertools
import time
from collections.abc import Callable
from typing import TypedDict

from langgraph.graph import END, StateGraph

from . import fit
from .catalog import Pick, select
from .compose import compose
from .layout import Layout, Placed
from .llm import DesignerLlm
from .models import TIERS, Brief, DesignRequest, DesignResult, PlacedOut, Proposal, Tier
from .templates import Slot, plan_slots

TITLES = {"budget": "Budget", "balanced": "Balanced", "premium": "Premium"}
MAX_RETRIES = 2


class State(TypedDict, total=False):
    request: DesignRequest
    brief: Brief
    slots: list[Slot]
    picks: dict[Tier, list[Pick]]
    placed: dict[Tier, list[Placed]]
    warnings: dict[Tier, list[str]]
    exclude: dict[Tier, set[str]]
    retry: list[Tier]
    rounds: int
    proposals: list[Proposal]


def _area_m2(poly: list[tuple[float, float]]) -> float:
    s = 0.0
    for i, (x0, z0) in enumerate(poly):
        x1, z1 = poly[(i + 1) % len(poly)]
        s += x0 * z1 - x1 * z0
    return abs(s) / 2 / 1e6


def build_graph(llm: DesignerLlm, emit: Callable[[str, float], None]) -> object:
    layouts: dict[str, Layout] = {}

    def layout_for(req: DesignRequest) -> Layout:
        if "room" not in layouts:
            layouts["room"] = Layout(req.room, req.walls, req.openings, req.obstacles)
        return layouts["room"]

    def room_size(req: DesignRequest) -> tuple[float, float]:
        x0, z0, x1, z1 = layout_for(req).bbox
        return (x1 - x0, z1 - z0)

    def brief_node(state: State) -> State:
        emit("brief", 0.1)
        req = state["request"]
        a = req.brief
        x, z = room_size(req)
        room = {
            "type": req.room.type,
            "name": req.room.name,
            "widthM": round(x / 1000, 2),
            "depthM": round(z / 1000, 2),
            "doors": sum(o.type == "door" for o in req.openings),
            "windows": sum(o.type == "window" for o in req.openings),
            "keptItems": [o.label for o in req.obstacles][:20],
        }
        brief = llm.brief(a, room) or Brief(
            room_use=a.room_use,
            styles=a.styles,
            colours=a.colours,
            must_haves=a.must_haves,
            avoid=a.avoid,
            budget_min_minor=a.budget_min_minor,
            budget_max_minor=a.budget_max_minor,
        )
        return {"brief": brief}

    def plan_node(state: State) -> State:
        emit("plan", 0.25)
        req = state["request"]
        b = state["brief"]
        room_type = req.room.type if req.room.type != "other" else b.room_use
        slots = plan_slots(room_type, _area_m2(req.room.polygon), b.must_haves, b.avoid)
        return {
            "slots": slots,
            "exclude": {t: set() for t in TIERS},
            "retry": list(TIERS),
            "rounds": 0,
            "picks": {},
            "placed": {},
            "warnings": {},
        }

    def select_node(state: State) -> State:
        emit("select", 0.4 + 0.1 * state["rounds"])
        req = state["request"]
        picks = dict(state["picks"])
        warnings = dict(state["warnings"])
        for tier in state["retry"]:
            p, w = select(
                [Slot(s.kind, s.count, s.required, s.priority) for s in state["slots"]],
                req.candidates,
                state["brief"],
                tier,
                room_size(req),
                state["exclude"][tier],
            )
            picks[tier], warnings[tier] = p, w
        return {"picks": picks, "warnings": warnings}

    def layout_node(state: State) -> State:
        emit("layout", 0.55 + 0.1 * state["rounds"])
        req = state["request"]
        placed = dict(state["placed"])
        warnings = dict(state["warnings"])
        for tier in state["retry"]:
            items, w = compose(layout_for(req), state["picks"][tier], req.obstacles)
            placed[tier] = items
            warnings[tier] = [*warnings[tier], *w]
        return {"placed": placed, "warnings": warnings}

    def critic_node(state: State) -> State:
        emit("critic", 0.75)
        retry: list[Tier] = []
        exclude = {t: set(v) for t, v in state["exclude"].items()}
        for tier in TIERS:
            placed_kinds = {p.pick.kind for p in state["placed"].get(tier, [])}
            for pick in state["picks"].get(tier, []):
                if pick.slot.required and pick.kind not in placed_kinds:
                    # No space for it: try a smaller alternative next round.
                    exclude[tier].add(pick.product.variant_id)
                    if tier not in retry:
                        retry.append(tier)
        if state["rounds"] >= MAX_RETRIES:
            retry = []
        return {"retry": retry, "exclude": exclude, "rounds": state["rounds"] + 1}

    def explain_node(state: State) -> State:
        emit("explain", 0.85)
        brief = state["brief"]
        proposals: list[Proposal] = []
        for tier in TIERS:
            items: list[PlacedOut] = []
            for p in state["placed"].get(tier, []):
                c = p.pick.product
                matching = [s for s in c.style_tags if s in brief.styles]
                reason = (
                    f"Matches your {', '.join(s.replace('_', ' ') for s in matching)} style"
                    if matching
                    else "A neutral piece that suits the room"
                ) + f"; {c.width_mm / 10:g} × {c.depth_mm / 10:g} cm fits the space."
                items.append(
                    PlacedOut(
                        variant_id=c.variant_id,
                        kind=p.pick.kind,
                        title=c.title,
                        pos=(int(p.pos[0]), int(p.pos[1]), int(p.pos[2])),
                        rot_y=p.rot_y,
                        wall_id=p.wall_id,
                        price_minor=c.price_minor,
                        reason=reason,
                    )
                )
            total = sum(i.price_minor for i in items)
            proposals.append(
                Proposal(
                    tier=tier,
                    title=TITLES[tier],
                    total_minor=total,
                    rationale=f"{len(items)} pieces for {total / 100:,.0f} AED.",
                    items=items,
                    warnings=sorted(set(state["warnings"].get(tier, []))),
                )
            )
        # Say so when the catalog offers nothing different for a higher tier.
        for prev, cur in itertools.pairwise(proposals):
            if cur.items and sorted(i.variant_id for i in cur.items) == sorted(
                i.variant_id for i in prev.items
            ):
                cur.warnings.append(f"same_as:{prev.tier}")
        llm.explain(brief, proposals)
        return {"proposals": proposals}

    g: StateGraph[State] = StateGraph(State)
    g.add_node("brief", brief_node)
    g.add_node("plan", plan_node)
    g.add_node("select", select_node)
    g.add_node("layout", layout_node)
    g.add_node("critic", critic_node)
    g.add_node("explain", explain_node)
    g.set_entry_point("brief")
    g.add_edge("brief", "plan")
    g.add_edge("plan", "select")
    g.add_edge("select", "layout")
    g.add_edge("layout", "critic")
    g.add_conditional_edges(
        "critic",
        lambda s: "select" if s["retry"] else "explain",
        {"select": "select", "explain": "explain"},
    )
    g.add_edge("explain", END)
    return g.compile()


def design(
    request: DesignRequest, llm: DesignerLlm, emit: Callable[[str, float], None] = lambda s, p: None
) -> DesignResult:
    started = time.monotonic()
    graph = build_graph(llm, emit)
    state: State = graph.invoke({"request": request})  # type: ignore[attr-defined]
    warnings: list[str] = []
    if all(not p.items for p in state["proposals"]):
        warnings.append("nothing_fits")
    # Every proposal is re-checked here with the shared fit rules: the guarantee the API relies on.
    layout = Layout(request.room, request.walls, request.openings, request.obstacles)
    by_id = {c.variant_id: c for c in request.candidates}
    kept = [
        fit.Item(f"o{i}", ob.pos, ob.rot_y, ob.width_mm, ob.depth_mm, ob.height_mm, ob.placement)
        for i, ob in enumerate(request.obstacles)
    ]
    for p in state["proposals"]:
        items = []
        for i, it in enumerate(p.items):
            c = by_id[it.variant_id]
            placement = "ceiling" if it.kind == "pendant" else c.placement
            items.append(
                fit.Item(
                    f"p{i}",
                    it.pos,
                    it.rot_y,
                    c.width_mm,
                    c.depth_mm,
                    c.height_mm,
                    placement,
                    it.wall_id,
                )
            )
        problems = [
            w for w in fit.check_fit(layout.fit_floor, items + kept) if w.item_id.startswith("p")
        ]
        if problems:
            raise RuntimeError(f"proposal {p.tier} failed the fit check: {problems[:3]}")
    warnings.append(f"took_ms:{round((time.monotonic() - started) * 1000)}")
    return DesignResult(
        brief=state["brief"], proposals=state["proposals"], warnings=warnings, llm=llm.usage.out()
    )
