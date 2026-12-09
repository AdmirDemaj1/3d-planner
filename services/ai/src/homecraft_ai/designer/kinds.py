"""What a catalog product is (sofa, nightstand, rug, …), from its title, category and size.

Products carry a category but no finer type; the designer needs the type to fill slots such as
"two nightstands beside the bed". Keywords decide, checked in order (most specific first).
"""

from __future__ import annotations

from .models import CandidateIn

KINDS = (
    "sofa",
    "armchair",
    "coffee_table",
    "side_table",
    "tv_unit",
    "sideboard",
    "bookcase",
    "wardrobe",
    "chest",
    "nightstand",
    "bed",
    "kids_bed",
    "dining_table",
    "dining_chair",
    "bench",
    "desk",
    "kids_desk",
    "desk_chair",
    "rug",
    "floor_lamp",
    "pendant",
    "plant",
    "mirror",
    "wall_art",
)

_RULES: list[tuple[str, tuple[str, ...]]] = [
    ("tv_unit", ("tv unit", "tv bench", "media unit", "tv stand")),
    ("nightstand", ("bedside", "nightstand", "night stand")),
    ("kids_bed", ("kids bed", "children's bed", "bunk bed")),
    ("kids_desk", ("kids desk", "children's desk")),
    ("desk_chair", ("office chair", "desk chair", "task chair")),
    ("dining_chair", ("dining chair",)),
    ("dining_table", ("dining table",)),
    ("coffee_table", ("coffee table",)),
    ("side_table", ("side table", "end table")),
    ("armchair", ("armchair", "lounge chair", "accent chair")),
    ("sofa", ("sofa", "couch", "settee")),
    ("wardrobe", ("wardrobe", "armoire")),
    ("chest", ("chest of drawers", "dresser")),
    ("sideboard", ("sideboard", "buffet")),
    ("bookcase", ("bookcase", "shelving", "bookshelf")),
    ("bed", (" bed", "bed ")),
    ("desk", ("desk",)),
    ("bench", ("bench",)),
    ("rug", ("rug", "carpet")),
    ("floor_lamp", ("floor lamp",)),
    ("pendant", ("pendant", "ceiling light", "chandelier")),
    ("plant", ("plant", " fig", "monstera", "in pot")),
    ("mirror", ("mirror",)),
    ("wall_art", ("print", "frame", "wall art", "poster")),
]


def kind_of(c: CandidateIn) -> str | None:
    title = f" {c.title.lower()} "
    for kind, words in _RULES:
        if any(w in title for w in words):
            # Sanity on size: a "bed" under 80 cm wide is a cushion, a "rug" must be flat.
            if kind == "rug" and c.height_mm > 40:
                return None
            if kind in ("bed", "kids_bed") and min(c.width_mm, c.depth_mm) < 800:
                return None
            return kind
    if c.category == "textiles-rugs" and c.height_mm <= 30:
        return "rug"
    return None
