import math

import cv2
import numpy as np
import pytest

from homecraft_vision.evaluation import score
from homecraft_vision.llm import NoReader, Reading
from homecraft_vision.models import RecognizedPlan
from homecraft_vision.pipeline import Progress, recognize
from homecraft_vision.raster import PlanImageError, binarize, estimate_skew, prepare
from homecraft_vision.synthetic import generate


def run(data: bytes, reader: object = None) -> RecognizedPlan:
    events = list(recognize(data, reader or NoReader()))  # type: ignore[arg-type]
    assert all(isinstance(e, Progress) for e in events[:-1])
    stages = [e.stage for e in events[:-1] if isinstance(e, Progress)]
    assert stages == ["preprocess", "walls", "rooms", "reading_text", "scale"]
    result = events[-1]
    assert isinstance(result, RecognizedPlan)
    return result


@pytest.mark.parametrize("seed", [1, 2, 3, 5, 8])
def test_synthetic_plans_are_recognised(seed: int) -> None:
    plan = generate(seed)
    result = run(plan.png)
    s = score(plan, result)
    assert s.wall_recall == 1.0
    assert s.wall_precision > 0.95
    assert s.rooms_match
    assert s.openings_found == s.openings_truth
    # Without a reader the scale is unknown and the plan must be calibrated by hand.
    assert result.scale is None
    assert "scale_unknown" in result.warnings and "llm_unavailable" in result.warnings


def test_windows_and_door_swings_are_classified() -> None:
    plan = generate(4)
    result = run(plan.png)
    kinds = sorted(o.type for o in result.openings)
    truth = sorted(o.kind for o in plan.openings)
    assert kinds == truth
    m = result.source_transform
    found = 0
    for o in (o for o in plan.openings if o.kind == "door"):
        wall = plan.walls[o.wall]
        length = math.dist(wall.a, wall.b)
        mid = o.offset + o.width / 2
        x, y = plan.to_px(
            (
                wall.a[0] + (wall.b[0] - wall.a[0]) * mid / length,
                wall.a[1] + (wall.b[1] - wall.a[1]) * mid / length,
            )
        )
        p = (m[0][0] * x + m[0][1] * y + m[0][2], m[1][0] * x + m[1][1] * y + m[1][2])
        for ro in result.openings:
            rw = next(w for w in result.walls if w.id == ro.wall_id)
            rl = math.dist(rw.a, rw.b)
            q = ro.offset_px + ro.width_px / 2
            rp = (rw.a[0] + (rw.b[0] - rw.a[0]) * q / rl, rw.a[1] + (rw.b[1] - rw.a[1]) * q / rl)
            if math.dist(rp, p) < 30 and ro.type == "door":
                # Truth swings are relative to the truth wall's direction; recognised walls run
                # left→right / top→bottom. "in"/"out" flips when the directions are opposite.
                same_dir = (rw.b[0] - rw.a[0]) * (wall.b[0] - wall.a[0]) + (rw.b[1] - rw.a[1]) * (
                    wall.b[1] - wall.a[1]
                ) > 0
                side_t, hinge_t = o.swing.split("-")  # type: ignore[union-attr]
                if not same_dir:
                    side_t = "out" if side_t == "in" else "in"
                    hinge_t = "right" if hinge_t == "left" else "left"
                assert ro.swing == f"{side_t}-{hinge_t}"
                found += 1
    assert found == sum(1 for o in plan.openings if o.kind == "door")


def test_rotated_scans_are_deskewed() -> None:
    plan = next(p for p in (generate(s) for s in range(1, 60)) if abs(p.rotation) > 1)
    result = run(plan.png)
    assert "deskewed" in result.warnings
    # All recognised walls are axis-aligned after deskewing.
    for w in result.walls:
        assert w.a[0] == w.b[0] or w.a[1] == w.b[1]
    assert score(plan, result).wall_recall == 1.0


def test_skew_estimate_matches_the_rotation() -> None:
    img = np.full((800, 1000), 255, np.uint8)
    cv2.rectangle(img, (100, 100), (900, 700), 0, 12)
    m = cv2.getRotationMatrix2D((500, 400), -3, 1.0)  # 3° clockwise on screen
    rotated = cv2.warpAffine(img, m, (1000, 800), borderValue=255)
    assert estimate_skew(binarize(rotated)) == pytest.approx(3, abs=0.3)


def test_vector_pdf_plans_are_rendered() -> None:
    # A tiny vector PDF: a 4.2 × 3.6 room drawn with thick filled rectangles.
    content = b"0 g 50 50 420 12 re f 50 398 420 12 re f 50 50 12 360 re f 458 50 12 360 re f"
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 520 460] /Contents 4 0 R >>",
        b"<< /Length " + str(len(content)).encode() + b" >>\nstream\n" + content + b"\nendstream",
    ]
    out = b"%PDF-1.4\n"
    offsets = []
    for i, obj in enumerate(objects, 1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n".encode() + obj + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode()
    out += b"".join(f"{o:010d} 00000 n \n".encode() for o in offsets)
    out += (
        f"trailer << /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    )
    result = run(out)
    assert len(result.walls) == 4
    assert len(result.rooms) == 1
    xs = sorted({round(p[0]) for w in result.walls for p in (w.a, w.b)})
    ys = sorted({round(p[1]) for w in result.walls for p in (w.a, w.b)})
    # Room proportions survive rendering: 408 × 348 PDF units between wall centres.
    assert (xs[-1] - xs[0]) / (ys[-1] - ys[0]) == pytest.approx(408 / 348, rel=0.02)


def test_unreadable_files_raise_a_clear_error() -> None:
    with pytest.raises(PlanImageError) as err:
        prepare(b"definitely not an image")
    assert err.value.code == "UNREADABLE_IMAGE"
    blank = cv2.imencode(".png", np.full((400, 400), 255, np.uint8))[1].tobytes()
    with pytest.raises(PlanImageError) as err:
        prepare(blank)
    assert err.value.code == "BLANK_IMAGE"


class TruthReader:
    """Reads the plan's own labels and dimensions (mapped into the processed image)."""

    def __init__(self, plan, transform):  # type: ignore[no-untyped-def]
        self.plan, self.m = plan, transform

    def px(self, p):  # type: ignore[no-untyped-def]
        x, y = self.plan.to_px(p)
        m = self.m
        return (m[0][0] * x + m[0][1] * y + m[0][2], m[1][0] * x + m[1][1] * y + m[1][2])

    def read(self, gray):  # type: ignore[no-untyped-def]
        labels = []
        for (x0, y0, x1, y1), (name, kind) in zip(
            self.plan.rooms, self.plan.room_names, strict=True
        ):
            labels.append((name, kind, *self.px(((x0 + x1) / 2, (y0 + y1) / 2))))
        dims = [(f"{v / 1000:.2f}", v, self.px(a), self.px(b)) for v, a, b in self.plan.dimensions]
        return Reading(labels, dims, None)


def test_labels_name_rooms_and_dimensions_give_the_scale() -> None:
    plan = generate(6)
    first = run(plan.png)
    result = run(plan.png, TruthReader(plan, first.source_transform))
    assert result.scale is not None
    m = first.source_transform
    true_mm_per_px = plan.mm_per_px / math.hypot(m[0][0], m[1][0])
    assert result.scale.mm_per_px == pytest.approx(true_mm_per_px, rel=0.01)
    assert result.scale.confidence >= 0.9
    assert {r.type for r in result.rooms} == {k for _, k in plan.room_names}
    assert all(r.name for r in result.rooms)
    assert "scale_unknown" not in result.warnings


def test_wide_sliding_door_drawn_with_thin_lines_keeps_the_room_closed() -> None:
    """A real plan (2-bed house) lost its living room: a 2.7 m sliding door wider than the plain
    door-gap limit left the outer wall open. Gaps with a drawn door/window symbol are bridged."""
    img = np.full((700, 1000), 255, np.uint8)
    t = 20
    cv2.rectangle(img, (100, 100), (900, 100 + t), 0, -1)  # top
    cv2.rectangle(img, (100, 100), (100 + t, 600), 0, -1)  # left
    cv2.rectangle(img, (880, 100), (900, 600), 0, -1)  # right
    cv2.rectangle(img, (100, 580), (330, 600), 0, -1)  # bottom, left part
    cv2.rectangle(img, (650, 580), (900, 600), 0, -1)  # bottom, right part (gap = 320 px = 16 T)
    for y in (584, 590, 596):  # sliding door panels drawn as thin lines across the gap
        cv2.line(img, (330, y), (650, y), 0, 1)
    result = run(cv2.imencode(".png", img)[1].tobytes())
    assert len(result.rooms) == 1
    bottom = max((w for w in result.walls if w.a[1] == w.b[1]), key=lambda w: w.a[1])
    assert abs(bottom.b[0] - bottom.a[0]) > 700  # one wall, spanning the opening
    assert any(o.wall_id == bottom.id and o.width_px > 280 for o in result.openings)

    # The same gap left empty (a real open side) is not closed.
    img[575:605, 331:650] = 255
    assert len(run(cv2.imencode(".png", img)[1].tobytes()).rooms) == 0
