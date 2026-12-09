"""Catalog agent tools and the budget optimiser (deterministic; the LLM explains, it does not
price). Only real, in-stock products from the request's candidate list are ever chosen."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

from .kinds import kind_of
from .models import Brief, CandidateIn, Tier
from .templates import Slot

# Where each tier aims inside the shopper's budget range (fraction from min to max).
TIER_CAP = {"budget": 0.4, "balanced": 0.72, "premium": 1.0}
# How far into the budget range each tier fills by upgrading where the style still matches.
TIER_FILL = {"budget": 0.0, "balanced": 0.5, "premium": 0.85}
# How much each tier cares about price when matching style (negative = prefers pricier).
TIER_PRICE_WEIGHT = {"budget": 1.6, "balanced": 0.4, "premium": -0.6}


@dataclass
class Pick:
    slot: Slot
    product: CandidateIn
    kind: str

    @property
    def cost(self) -> int:
        return self.product.price_minor * self.slot.count


def _norm(words: Sequence[str]) -> set[str]:
    return {w.strip().lower().replace(" ", "_").replace("-", "_") for w in words if w.strip()}


def style_score(c: CandidateIn, brief: Brief) -> float:
    styles = _norm(brief.styles)
    tags = _norm(c.style_tags)
    score = 3.0 * len(tags & styles) / len(styles) if styles else 1.0
    colours = [x.lower() for x in brief.colours]
    if colours and any(
        col in own.lower() or own.lower() in col
        for col in colours
        for own in c.colours + c.materials
    ):
        score += 1.0
    return score


def search_products(
    candidates: Sequence[CandidateIn], kind: str, count: int, room_size: tuple[float, float]
) -> list[CandidateIn]:
    """Tool: in-stock products of a kind that can physically fit the room."""
    short, long = sorted(room_size)
    out = []
    for c in candidates:
        if kind_of(c) != kind or c.stock < count:
            continue
        a, b = sorted((c.width_mm, c.depth_mm))
        limit = 0.85 if kind == "rug" else 1.0
        if a > (short - 200) * limit or b > (long - 200) * limit:
            continue
        out.append(c)
    return out


def check_stock(c: CandidateIn, count: int) -> bool:
    """Tool: enough units for the slot."""
    return c.stock >= count


def _rank(options: list[CandidateIn], brief: Brief, tier: Tier) -> list[tuple[float, CandidateIn]]:
    prices = [o.price_minor for o in options]
    lo, hi = min(prices), max(prices)
    w = TIER_PRICE_WEIGHT[tier]
    scored = [
        (style_score(o, brief) - w * (o.price_minor - lo) / (hi - lo + 1), o) for o in options
    ]
    return sorted(scored, key=lambda x: (-x[0], x[1].price_minor, x[1].variant_id))


def select(
    slots: Sequence[Slot],
    candidates: Sequence[CandidateIn],
    brief: Brief,
    tier: Tier,
    room_size: tuple[float, float],
    exclude: set[str] | None = None,
) -> tuple[list[Pick], list[str]]:
    """Picks one product per slot for the tier, then fits the total into the tier's budget."""
    exclude = exclude or set()
    warnings: list[str] = []
    options: dict[str, list[CandidateIn]] = {}
    picks: list[Pick] = []
    for slot in sorted(slots, key=lambda s: -s.priority):
        found = [
            c
            for c in search_products(candidates, slot.kind, slot.count, room_size)
            if c.variant_id not in exclude
        ]
        if not found:
            if slot.required:
                warnings.append(f"no_product:{slot.kind}")
            continue
        options[slot.kind] = found
        picks.append(Pick(slot, _rank(found, brief, tier)[0][1], slot.kind))

    lo, hi = brief.budget_min_minor, brief.budget_max_minor
    cap = round(lo + TIER_CAP[tier] * (hi - lo))
    total = sum(p.cost for p in picks)

    # Over the cap: swap to cheaper alternatives (best saving per style lost), then drop optional
    # slots from the lowest priority up.
    while total > cap:
        best: tuple[float, int, CandidateIn] | None = None
        for i, p in enumerate(picks):
            current = style_score(p.product, brief)
            for o in options[p.kind]:
                saving = (p.product.price_minor - o.price_minor) * p.slot.count
                if saving <= 0:
                    continue
                loss = max(0.0, current - style_score(o, brief))
                value = saving / (loss + 0.25)
                if best is None or value > best[0]:
                    best = (value, i, o)
        if best is not None:
            _, i, o = best
            total -= (picks[i].product.price_minor - o.price_minor) * picks[i].slot.count
            picks[i] = Pick(picks[i].slot, o, picks[i].kind)
            continue
        optional = [p for p in picks if not p.slot.required]
        if not optional:
            break
        drop = min(optional, key=lambda p: (p.slot.priority, -p.cost))
        picks.remove(drop)
        total -= drop.cost
        warnings.append(f"dropped_for_budget:{drop.kind}")
    if total > hi:
        warnings.append("over_budget")

    # Under the tier's fill target (at least the minimum): upgrade where style holds and the
    # cap allows, so the three proposals differ in quality, not only in price.
    fill = max(lo, round(lo + TIER_FILL[tier] * (hi - lo)))
    while total < fill:
        best_up: tuple[float, int, CandidateIn] | None = None
        for i, p in enumerate(picks):
            current = style_score(p.product, brief)
            for o in options[p.kind]:
                extra = (o.price_minor - p.product.price_minor) * p.slot.count
                # Premium may step one style away for better pieces; the others stay strict.
                tolerance = 1.5 if tier == "premium" else 0.5
                if extra <= 0 or total + extra > cap or style_score(o, brief) < current - tolerance:
                    continue
                gain = style_score(o, brief) - current + extra / max(cap, 1)
                if best_up is None or gain > best_up[0]:
                    best_up = (gain, i, o)
        if best_up is None:
            break
        _, i, o = best_up
        total += (o.price_minor - picks[i].product.price_minor) * picks[i].slot.count
        picks[i] = Pick(picks[i].slot, o, picks[i].kind)
    return picks, warnings
