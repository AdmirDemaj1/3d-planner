from fastapi.testclient import TestClient

from homecraft_ai.main import app

from .conftest import TEST_TOKEN

client = TestClient(app)


def test_health_is_public() -> None:
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"
    assert res.json()["service"] == "ai"


def test_internal_ping_requires_token() -> None:
    assert client.get("/internal/ping").status_code == 401


def test_internal_ping_rejects_wrong_token() -> None:
    res = client.get("/internal/ping", headers={"Authorization": "Bearer wrong-token"})
    assert res.status_code == 401


def test_internal_ping_accepts_service_token() -> None:
    res = client.get("/internal/ping", headers={"Authorization": f"Bearer {TEST_TOKEN}"})
    assert res.status_code == 200
    assert res.json() == {"ok": True}
