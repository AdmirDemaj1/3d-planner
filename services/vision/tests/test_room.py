import io
import json
import math
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from homecraft_vision.main import app
from homecraft_vision.room_geometry import (
    Camera,
    PhotoClicks,
    ReconstructionError,
    floor_point,
    reconstruct,
)
from homecraft_vision.room_photos import ClaudeStyleReader, NoStyleReader, load_photo
from homecraft_vision.synthetic_room import TrueCamera, corner_photos
from homecraft_vision.vanishing import estimate_camera

from .conftest import TEST_TOKEN

FIXTURE = (
    Path(__file__).resolve().parents[3] / "packages" / "geometry" / "fixtures" / "photo-room.json"
)


def true_camera(c: TrueCamera) -> Camera:
    r = c.rotation_wc()
    return Camera(c.f, c.width / 2, c.height / 2, tuple(tuple(float(x) for x in row) for row in r))  # type: ignore[arg-type]


def clicks_for(seed: int, estimated: bool) -> tuple[tuple[float, float, float], list[PhotoClicks]]:
    room, photos = corner_photos(seed)
    out = []
    for p in photos:
        if len(p.floor_corners) < 2:
            continue
        if estimated:
            est = estimate_camera(p.image)
            out.append(PhotoClicks(est.camera, p.floor_corners, p.wall, p.ceiling, est.confidence))
        else:
            out.append(PhotoClicks(true_camera(p.camera), p.floor_corners, p.wall, p.ceiling))
    return room, out


def test_reconstruction_is_exact_with_true_cameras() -> None:
    (w, d, h), clicks = clicks_for(2, estimated=False)
    by_wall = reconstruct(clicks, "wall_length", w, wall=0)
    assert by_wall.depth_mm == pytest.approx(d, rel=0.002)
    assert by_wall.ceiling_mm == pytest.approx(h, rel=0.005)
    by_ceiling = reconstruct(clicks, "ceiling_height", h)
    assert by_ceiling.width_mm == pytest.approx(w, rel=0.005)
    assert by_ceiling.depth_mm == pytest.approx(d, rel=0.005)


def test_rectangular_room_from_four_corner_photos_within_5_percent() -> None:
    """Sprint 9 acceptance, on rendered rooms with cameras estimated from the images."""
    for seed in (2, 12, 21):
        (w, d, h), clicks = clicks_for(seed, estimated=True)
        est = reconstruct(clicks, "wall_length", w, wall=0)
        assert abs(est.depth_mm / d - 1) <= 0.05
        assert est.ceiling_mm is None or abs(est.ceiling_mm / h - 1) <= 0.05


def test_camera_estimate_matches_the_true_camera() -> None:
    _, photos = corner_photos(2)
    p = photos[1]
    est = estimate_camera(p.image)
    assert est.camera.f == pytest.approx(p.camera.f, rel=0.02)
    up_true = np.asarray(true_camera(p.camera).r_wc)[1]
    up_est = np.asarray(est.camera.r_wc)[1]
    assert math.degrees(math.acos(min(1.0, abs(float(up_true @ up_est))))) < 0.3
    assert est.confidence >= 0.9


def test_reconstruction_errors_and_warnings() -> None:
    _, clicks = clicks_for(2, estimated=False)
    with pytest.raises(ReconstructionError) as err:
        reconstruct([c for c in clicks if c.wall % 2 == 0], "wall_length", 3000)
    assert err.value.code == "WALLS_MISSING"
    no_ceiling = [PhotoClicks(c.camera, c.floor, c.wall, None) for c in clicks]
    with pytest.raises(ReconstructionError) as err:
        reconstruct(no_ceiling, "ceiling_height", 2600)
    assert err.value.code == "CEILING_NOT_MARKED"
    assert "assumed_equal_camera_height" in reconstruct(no_ceiling, "wall_length", 3000).warnings
    sky = [PhotoClicks(clicks[0].camera, [(10.0, 1.0), (20.0, 1.0)], 0)]
    assert floor_point(clicks[0].camera, 10, 1) is None
    with pytest.raises(ReconstructionError):
        reconstruct(sky + clicks, "wall_length", 3000)
    # A photo whose camera fits badly is ignored when another photo shows the same wall direction.
    shaky = [
        PhotoClicks(c.camera, c.floor, c.wall, c.ceiling, 0.5 if i == 0 else 1.0)
        for i, c in enumerate(clicks)
    ]
    assert "photo_ignored" in reconstruct(shaky, "wall_length", 3000).warnings


def test_shared_fixture_matches() -> None:
    """packages/geometry tests the TypeScript port against the same fixture."""
    (_w, d, _h), clicks = clicks_for(2, estimated=False)
    depth_mm = round(d)
    est = reconstruct(clicks, "wall_length", depth_mm, wall=1)
    fixture = {
        "measurement": {"kind": "wall_length", "mm": depth_mm, "wall": 1},
        "photos": [
            {
                "camera": {
                    "f": c.camera.f,
                    "cx": c.camera.cx,
                    "cy": c.camera.cy,
                    "rWc": [list(r) for r in c.camera.r_wc],
                },
                "floor": [list(p) for p in c.floor],
                "wall": c.wall,
                "ceiling": {"corner": c.ceiling[0], "point": list(c.ceiling[1])}
                if c.ceiling
                else None,
            }
            for c in clicks
        ],
        "expected": {"widthMm": est.width_mm, "depthMm": est.depth_mm, "ceilingMm": est.ceiling_mm},
    }
    if not FIXTURE.exists():
        FIXTURE.write_text(json.dumps(fixture, indent=2) + "\n")
    assert json.loads(FIXTURE.read_text())["expected"] == fixture["expected"]


def jpeg(image: Image.Image, exif: Image.Exif | None = None) -> bytes:
    buf = io.BytesIO()
    image.save(buf, format="JPEG", exif=exif or Image.Exif())
    return buf.getvalue()


def test_photos_are_rotated_by_exif_and_give_a_focal_prior() -> None:
    exif = Image.Exif()
    exif[0x0112] = 6  # rotated 90° clockwise
    exif.get_ifd(0x8769)[0xA405] = 26  # 26 mm equivalent
    photo = load_photo(jpeg(Image.new("RGB", (800, 600), "white"), exif))
    assert photo.gray.shape == (800, 600)  # portrait after the EXIF rotation
    assert photo.focal_prior_px == pytest.approx(26 / 36 * 800)
    assert load_photo(jpeg(Image.new("RGB", (800, 600)))).focal_prior_px is None


class FakeMessages:
    def __init__(self, result: Any) -> None:
        self.result, self.calls = result, []

    def parse(self, **kwargs: Any) -> Any:
        self.calls.append(kwargs)
        return self.result


def test_style_reader_cleans_the_profile() -> None:
    parsed = SimpleNamespace(
        summary="  Scandinavian,\n light oak ",
        styles=["scandinavian", "minimalist", "japandi", "boho"],
        colours=["white", " "],
        materials=["oak"],
        existing_items=["bed", "wardrobe"],
    )
    usage = SimpleNamespace(
        input_tokens=5000,
        output_tokens=200,
        cache_creation_input_tokens=0,
        cache_read_input_tokens=0,
    )
    messages = FakeMessages(
        SimpleNamespace(stop_reason="end_turn", parsed_output=parsed, usage=usage)
    )
    reader = ClaudeStyleReader(
        SimpleNamespace(beta=SimpleNamespace(messages=messages)), "claude-opus-5-5"
    )  # type: ignore[arg-type]
    profile, cost, warning = reader.read([np.zeros((100, 100, 3), np.uint8)] * 2)
    assert warning is None and cost is not None and profile is not None
    assert profile.summary == "Scandinavian, light oak"
    assert profile.styles == ["scandinavian", "minimalist", "japandi"]
    assert profile.colours == ["white"]
    call = messages.calls[0]
    assert sum(1 for c in call["messages"][0]["content"] if c["type"] == "image") == 2
    assert call["fallbacks"] == "default"
    assert NoStyleReader().read([]) == (None, None, "llm_unavailable")


def test_endpoint_returns_cameras_for_each_photo() -> None:
    client = TestClient(app)
    auth = {"Authorization": f"Bearer {TEST_TOKEN}"}
    _, photos = corner_photos(2)
    files = [("photos", (f"p{i}.jpg", p.jpeg, "image/jpeg")) for i, p in enumerate(photos[:2])]
    res = client.post("/internal/analyze-room-photos", files=files, headers=auth)
    lines = [json.loads(x) for x in res.text.splitlines()]
    assert lines[-1]["type"] == "result"
    result = lines[-1]["result"]
    assert [p["index"] for p in result["photos"]] == [0, 1]
    assert result["photos"][0]["f"] == pytest.approx(photos[0].camera.f, rel=0.03)
    assert result["style"] is None and "llm_unavailable" in result["warnings"]
    bad = client.post(
        "/internal/analyze-room-photos",
        files=[("photos", ("x.jpg", b"nope", "image/jpeg"))],
        headers=auth,
    )
    assert json.loads(bad.text.splitlines()[-1])["code"] == "UNREADABLE_PHOTO"
    assert client.post("/internal/analyze-room-photos", files=files).status_code == 401
