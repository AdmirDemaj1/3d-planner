"""Runs the SAME fixtures as packages/geometry (Vitest) so TS and Python agree."""

import json
from pathlib import Path

import pytest

from homecraft_ai.units import (
    feet_inches_to_mm,
    inches_to_mm,
    m_to_mm,
    mm_to_m,
    polygon_area_mm2,
)

FIXTURES = Path(__file__).resolve().parents[3] / "packages" / "geometry" / "fixtures"
UNITS = json.loads((FIXTURES / "units.json").read_text())
POLYGONS = json.loads((FIXTURES / "polygons.json").read_text())


@pytest.mark.parametrize("case", UNITS["mmToM"])
def test_mm_to_m(case: dict[str, float]) -> None:
    assert mm_to_m(int(case["mm"])) == pytest.approx(case["m"], abs=1e-12)


@pytest.mark.parametrize("case", UNITS["mToMm"])
def test_m_to_mm(case: dict[str, float]) -> None:
    assert m_to_mm(case["m"]) == case["mm"]


@pytest.mark.parametrize("case", UNITS["inchesToMm"])
def test_inches_to_mm(case: dict[str, float]) -> None:
    assert inches_to_mm(case["inches"]) == case["mm"]


@pytest.mark.parametrize("case", UNITS["feetInchesToMm"])
def test_feet_inches_to_mm(case: dict[str, float]) -> None:
    assert feet_inches_to_mm(case["feet"], case["inches"]) == case["mm"]


@pytest.mark.parametrize("case", POLYGONS["cases"], ids=lambda c: c["name"])
def test_polygon_area(case: dict[str, object]) -> None:
    assert polygon_area_mm2(case["polygon"]) == case["areaMm2"]  # type: ignore[arg-type]
