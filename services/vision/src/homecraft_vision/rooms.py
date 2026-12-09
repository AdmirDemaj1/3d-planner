"""Rooms are the closed faces of the wall centreline graph (the same rule as packages/geometry
`detectRooms`, so the editor re-detects the same rooms after import)."""

from __future__ import annotations

from collections.abc import Sequence

from shapely import LineString, Point, Polygon
from shapely.ops import polygonize, unary_union

from .models import RecognizedRoom, RecognizedWall, RoomType


def detect_rooms(walls: Sequence[RecognizedWall], thickness: float) -> list[RecognizedRoom]:
    lines = [LineString([w.a, w.b]) for w in walls if w.a != w.b]
    if not lines:
        return []
    noded = unary_union(lines)
    min_area = (thickness * 5) ** 2
    faces = [p for p in polygonize(noded) if p.area >= min_area]
    faces.sort(key=lambda p: (round(p.centroid.y), round(p.centroid.x)))
    rooms: list[RecognizedRoom] = []
    for i, face in enumerate(faces):
        simple = face.simplify(1.0, preserve_topology=True)
        if not isinstance(simple, Polygon):
            continue
        coords = list(simple.exterior.coords)[:-1]
        # Thin slivers (two walls drawn very close) are not rooms.
        if simple.area / max(simple.length, 1) < thickness * 1.2:
            continue
        rooms.append(
            RecognizedRoom(
                id=f"r{i + 1}",
                polygon=[(round(x, 1), round(y, 1)) for x, y in coords],
                confidence=0.6,
            )
        )
    return rooms


def label_rooms(
    rooms: list[RecognizedRoom], labels: Sequence[tuple[str, RoomType, float, float]]
) -> list[RecognizedRoom]:
    """Gives each room the label (name, type) whose text sits inside it. A room with several
    labels keeps the first; labels outside every room are ignored."""
    out: list[RecognizedRoom] = []
    for room in rooms:
        poly = Polygon(room.polygon)
        hit = next((lab for lab in labels if poly.contains(Point(lab[2], lab[3]))), None)
        if hit:
            out.append(
                room.model_copy(update={"name": hit[0][:80], "type": hit[1], "confidence": 0.8})
            )
        else:
            out.append(room)
    return out
