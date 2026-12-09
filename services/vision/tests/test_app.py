import json

from fastapi.testclient import TestClient

from homecraft_vision.main import app
from homecraft_vision.synthetic import generate

from .conftest import TEST_TOKEN

client = TestClient(app)
AUTH = {"Authorization": f"Bearer {TEST_TOKEN}"}


def test_health_is_public() -> None:
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json()["service"] == "vision"


def test_recognize_requires_the_service_token() -> None:
    assert client.post("/internal/recognize-plan", content=b"x").status_code == 401
    res = client.post(
        "/internal/recognize-plan", content=b"x", headers={"Authorization": "Bearer nope"}
    )
    assert res.status_code == 401


def test_recognize_streams_progress_then_the_result() -> None:
    res = client.post("/internal/recognize-plan", content=generate(2).png, headers=AUTH)
    assert res.status_code == 200
    assert res.headers["content-type"].startswith("application/x-ndjson")
    lines = [json.loads(line) for line in res.text.splitlines()]
    assert [line["type"] for line in lines[:-1]] == ["progress"] * 5
    result = lines[-1]
    assert result["type"] == "result"
    plan = result["result"]
    assert {
        "imageWidth",
        "imagePngBase64",
        "walls",
        "openings",
        "rooms",
        "scale",
        "sourceTransform",
    } <= set(plan)
    assert plan["walls"][0].keys() >= {"id", "a", "b", "thicknessPx", "confidence"}


def test_bad_files_end_the_stream_with_an_error() -> None:
    res = client.post("/internal/recognize-plan", content=b"not an image", headers=AUTH)
    last = json.loads(res.text.splitlines()[-1])
    assert last == {
        "type": "error",
        "code": "UNREADABLE_IMAGE",
        "message": "The file could not be read as an image.",
    }
    assert client.post("/internal/recognize-plan", content=b"", headers=AUTH).status_code == 400
