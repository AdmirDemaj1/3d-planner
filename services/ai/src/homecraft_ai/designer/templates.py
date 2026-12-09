"""What a room needs: slots per room type, grouped into blocks the layout solver places together
(a bed with its nightstands, a sofa with its coffee table, a dining table with its chairs)."""

from __future__ import annotations

from dataclasses import dataclass

ANCHORS = {
    "sofa_group": ("sofa",),
    "bed_group": ("bed", "kids_bed"),
    "dining_group": ("dining_table",),
    "desk_group": ("desk", "kids_desk"),
}
# Members that follow their anchor's block.
MEMBERS = {
    "coffee_table": "sofa_group",
    "side_table": "sofa_group",
    "nightstand": "bed_group",
    "dining_chair": "dining_group",
    "desk_chair": "desk_group",
}


@dataclass
class Slot:
    kind: str
    count: int = 1
    required: bool = False
    # Higher is placed first and dropped last.
    priority: int = 1


def _base(room_type: str, area_m2: float) -> list[Slot]:
    if room_type in ("bedroom",):
        return [
            Slot("bed", required=True, priority=10),
            Slot("nightstand", 2, priority=6),
            Slot("wardrobe", required=area_m2 >= 9, priority=7),
            Slot("rug", priority=3),
            Slot("chest", priority=2),
            Slot("pendant", priority=3),
            Slot("mirror", priority=2),
            Slot("plant", priority=1),
        ]
    if room_type == "kids":
        return [
            Slot("kids_bed", required=True, priority=10),
            Slot("nightstand", 1, priority=4),
            Slot("kids_desk", priority=5),
            Slot("bookcase", priority=4),
            Slot("rug", priority=3),
            Slot("pendant", priority=2),
        ]
    if room_type == "dining":
        return [
            Slot("dining_table", required=True, priority=10),
            Slot("dining_chair", 4, required=True, priority=9),
            Slot("sideboard", priority=5),
            Slot("pendant", priority=4),
            Slot("plant", priority=2),
            Slot("wall_art", priority=1),
        ]
    if room_type == "office":
        return [
            Slot("desk", required=True, priority=10),
            Slot("desk_chair", required=True, priority=9),
            Slot("bookcase", priority=6),
            Slot("floor_lamp", priority=3),
            Slot("plant", priority=2),
            Slot("pendant", priority=2),
            Slot("rug", priority=1),
        ]
    if room_type in ("living", "other"):
        slots = [
            Slot("sofa", required=True, priority=10),
            Slot("coffee_table", priority=8),
            Slot("rug", priority=6),
            Slot("tv_unit", priority=7),
            Slot("side_table", priority=3),
            Slot("armchair", priority=4),
            Slot("floor_lamp", priority=3),
            Slot("plant", priority=2),
            Slot("pendant", priority=3),
            Slot("wall_art", priority=2),
        ]
        # An open living and dining area (as in many apartments) gets a dining group too.
        if area_m2 >= 26:
            slots += [
                Slot("dining_table", priority=7),
                Slot("dining_chair", 4, priority=6),
                Slot("sideboard", priority=2),
            ]
        return slots
    # Hallways, storage, laundry and the rest: a few useful pieces only.
    return [Slot("bookcase", priority=3), Slot("plant", priority=2), Slot("wall_art", priority=1)]


def plan_slots(
    room_type: str, area_m2: float, must_haves: list[str], avoid: list[str]
) -> list[Slot]:
    slots = _base(room_type, area_m2)
    kinds = {s.kind for s in slots}
    for kind in must_haves:
        if kind in kinds:
            for s in slots:
                if s.kind == kind:
                    s.required = True
                    s.priority = max(s.priority, 8)
        else:
            slots.append(Slot(kind, required=True, priority=8))
            kinds.add(kind)
            # A must-have member brings its anchor (chairs need a table).
            group = MEMBERS.get(kind)
            if group and not any(s.kind in ANCHORS[group] for s in slots):
                slots.append(Slot(ANCHORS[group][0], required=True, priority=9))
    return [s for s in slots if s.kind not in avoid]
