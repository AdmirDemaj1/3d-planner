"""Contract between the API and the designer (camelCase on the wire, all lengths integer mm,
prices integer minor units)."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

Tier = Literal["budget", "balanced", "premium"]
TIERS: tuple[Tier, ...] = ("budget", "balanced", "premium")


class Camel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class WallIn(Camel):
    id: str
    a: tuple[float, float]
    b: tuple[float, float]
    thickness: float


class OpeningIn(Camel):
    id: str
    wall_id: str
    type: Literal["door", "window"]
    offset: float
    width: float
    height: float
    sill_height: float | None = None
    swing: str | None = None


class ObstacleIn(Camel):
    """Something already in the room that stays (the shopper's own items, locked items)."""

    id: str
    label: str
    pos: tuple[float, float, float]
    rot_y: float
    width_mm: float
    depth_mm: float
    height_mm: float
    placement: Literal["floor", "wall", "ceiling", "on_surface", "outdoor"] = "floor"


class RoomIn(Camel):
    id: str
    type: str
    name: str | None = None
    polygon: list[tuple[float, float]] = Field(min_length=3)
    ceiling_height: float


class BriefIn(Camel):
    """What the shopper answered in the wizard (untrusted free text in `notes`)."""

    room_use: str
    styles: list[str] = Field(default_factory=list, max_length=6)
    colours: list[str] = Field(default_factory=list, max_length=8)
    must_haves: list[str] = Field(default_factory=list, max_length=12)
    avoid: list[str] = Field(default_factory=list, max_length=12)
    budget_min_minor: int = Field(ge=0)
    budget_max_minor: int = Field(gt=0)
    notes: str = Field(default="", max_length=500)


class CandidateIn(Camel):
    variant_id: str
    title: str
    category: str
    placement: Literal["floor", "wall", "ceiling", "on_surface", "outdoor"]
    width_mm: int
    depth_mm: int
    height_mm: int
    price_minor: int
    stock: int
    style_tags: list[str] = Field(default_factory=list)
    colours: list[str] = Field(default_factory=list)
    materials: list[str] = Field(default_factory=list)


class DesignRequest(Camel):
    room: RoomIn
    walls: list[WallIn]
    openings: list[OpeningIn]
    obstacles: list[ObstacleIn] = Field(default_factory=list)
    brief: BriefIn
    candidates: list[CandidateIn] = Field(max_length=2000)
    currency: str = "AED"


class Brief(Camel):
    """The structured brief the agents work from."""

    room_use: str
    styles: list[str]
    colours: list[str]
    must_haves: list[str]
    avoid: list[str]
    budget_min_minor: int
    budget_max_minor: int
    summary: str = ""


class PlacedOut(Camel):
    variant_id: str
    kind: str
    title: str
    pos: tuple[int, int, int]
    rot_y: float
    wall_id: str | None = None
    price_minor: int
    reason: str = ""


class Proposal(Camel):
    tier: Tier
    title: str
    total_minor: int
    rationale: str = ""
    items: list[PlacedOut]
    warnings: list[str] = Field(default_factory=list)


class LlmUsageOut(Camel):
    model: str
    input_tokens: int
    output_tokens: int
    cost_usd: float


class DesignResult(Camel):
    brief: Brief
    proposals: list[Proposal]
    warnings: list[str] = Field(default_factory=list)
    llm: LlmUsageOut | None = None
