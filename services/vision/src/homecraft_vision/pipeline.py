"""The recognition pipeline, as a generator of progress events ending in the result."""

from __future__ import annotations

import base64
from collections.abc import Iterator
from dataclasses import dataclass

from .llm import PlanReader
from .models import RecognizedPlan
from .raster import prepare, to_png
from .rooms import detect_rooms, label_rooms
from .scale import estimate_scale
from .walls import extract_segments, to_walls


@dataclass
class Progress:
    stage: str
    progress: float


def recognize(data: bytes, reader: PlanReader) -> Iterator[Progress | RecognizedPlan]:
    yield Progress("preprocess", 0.05)
    prepared = prepare(data)
    gray, binary, skew = prepared.gray, prepared.binary, prepared.skew
    warnings: list[str] = []
    if abs(skew) >= 0.15:
        warnings.append("deskewed")

    yield Progress("walls", 0.2)
    segments, thickness = extract_segments(binary)
    walls, openings = to_walls(binary, segments, thickness)
    if not walls:
        warnings.append("no_walls_found")
    if any(s.orient == "d" for s in segments):
        warnings.append("diagonal_walls_low_confidence")

    yield Progress("rooms", 0.35)
    rooms = detect_rooms(walls, thickness)
    if walls and not rooms:
        warnings.append("no_closed_rooms")

    yield Progress("reading_text", 0.45)
    reading = reader.read(gray)
    if reading.warning:
        warnings.append(reading.warning)
    rooms = label_rooms(rooms, reading.labels)

    yield Progress("scale", 0.9)
    scale, dimensions = estimate_scale(reading.dimensions, walls, thickness)
    if scale is None:
        warnings.append("scale_unknown")

    h, w = gray.shape
    yield RecognizedPlan(
        image_width=w,
        image_height=h,
        image_png_base64=base64.standard_b64encode(to_png(gray)).decode(),
        wall_thickness_px=round(thickness, 2),
        walls=walls,
        openings=openings,
        rooms=rooms,
        dimensions=dimensions,
        scale=scale,
        warnings=warnings,
        llm=reading.usage,
        source_transform=[[round(float(v), 6) for v in row] for row in prepared.transform],
    )
