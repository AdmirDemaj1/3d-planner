"""Python mirror of packages/geometry unit helpers (same fixtures, same results).

Storage is integer millimetres; never convert lengths anywhere else in this service.
"""

import math

MM_PER_M = 1000
MM_PER_INCH = 25.4
INCHES_PER_FOOT = 12
MM2_PER_M2 = 1_000_000


def round_mm(value: float) -> int:
    """Round half away from zero, matching the TypeScript implementation.

    Python's built-in round() uses banker's rounding, which would disagree with TS on .5 cases.
    """
    return int(math.copysign(math.floor(abs(value) + 0.5), value)) or 0


def mm_to_m(mm: int) -> float:
    return mm / MM_PER_M


def m_to_mm(m: float) -> int:
    return round_mm(m * MM_PER_M)


def inches_to_mm(inches: float) -> int:
    return round_mm(inches * MM_PER_INCH)


def feet_inches_to_mm(feet: float, inches: float = 0) -> int:
    return inches_to_mm(feet * INCHES_PER_FOOT + inches)


def polygon_area_mm2(polygon: list[tuple[int, int]] | list[list[int]]) -> float:
    """Absolute shoelace area in mm^2 of a closed plan polygon."""
    if len(polygon) < 3:
        return 0.0
    twice = 0
    for i, (x1, z1) in enumerate(polygon):
        x2, z2 = polygon[(i + 1) % len(polygon)]
        twice += x1 * z2 - x2 * z1
    return abs(twice) / 2
