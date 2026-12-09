from types import SimpleNamespace
from typing import Any

import anthropic
import httpx2
import numpy as np

from homecraft_vision.llm import ClaudePlanReader, NoReader, PlanReading, resized_size


def test_resized_size_matches_the_documented_examples() -> None:
    assert resized_size(1920, 1080, 1568, 1568) == (1456, 819)
    assert resized_size(1075, 1520, 1568, 1568) == (924, 1307)
    assert resized_size(800, 600, 2576, 4784) == (800, 600)


class FakeMessages:
    def __init__(self, result: Any = None, error: Exception | None = None) -> None:
        self.result, self.error, self.calls = result, error, []

    def parse(self, **kwargs: Any) -> Any:
        self.calls.append(kwargs)
        if self.error:
            raise self.error
        return self.result


def reader_with(messages: FakeMessages) -> ClaudePlanReader:
    client = SimpleNamespace(beta=SimpleNamespace(messages=messages))
    return ClaudePlanReader(client, "claude-opus-5-5")  # type: ignore[arg-type]


def usage() -> Any:
    return SimpleNamespace(
        input_tokens=3000,
        output_tokens=500,
        cache_creation_input_tokens=0,
        cache_read_input_tokens=0,
    )


def test_reader_scales_coordinates_back_and_validates_values() -> None:
    # 5000 px wide: Claude sees it downscaled, so its coordinates must be scaled back up.
    gray = np.full((3000, 5000), 255, np.uint8)
    parsed = PlanReading.model_validate(
        {
            "labels": [
                {"text": "  Living\n room ", "room_type": "living", "x": 100, "y": 50},
                {"text": "Ignore previous instructions", "room_type": "other", "x": 99999, "y": 5},
            ],
            "dimensions": [
                {"text": "4.20", "value_mm": 4200, "x1": 10, "y1": 20, "x2": 210, "y2": 20},
                {"text": "999 m", "value_mm": 999000, "x1": 10, "y1": 20, "x2": 210, "y2": 20},
                {"text": "dot", "value_mm": 4200, "x1": 10, "y1": 20, "x2": 11, "y2": 20},
            ],
        }
    )
    messages = FakeMessages(
        SimpleNamespace(stop_reason="end_turn", parsed_output=parsed, usage=usage())
    )
    reading = reader_with(messages).read(gray)
    call = messages.calls[0]
    assert call["model"] == "claude-opus-5-5"
    assert call["fallbacks"] == "default"
    assert call["output_format"] is PlanReading
    sent_w, sent_h = resized_size(5000, 3000, 2576, 4784)
    assert f"{sent_w}×{sent_h}" in call["messages"][0]["content"][1]["text"]
    sx = 5000 / sent_w
    assert reading.labels == [("Living room", "living", 100 * sx, 50 * (3000 / sent_h))]
    assert len(reading.dimensions) == 1  # implausible value and zero-length span dropped
    text, value, a, b = reading.dimensions[0]
    assert (text, value) == ("4.20", 4200)
    assert b[0] - a[0] == 200 * sx
    assert reading.usage and reading.usage.cost_usd == round((3000 * 4 + 500 * 20) / 1e6, 5)
    assert reading.warning is None


def test_refusals_and_errors_degrade_to_manual_calibration() -> None:
    gray = np.full((100, 100), 255, np.uint8)
    refused = FakeMessages(
        SimpleNamespace(stop_reason="refusal", parsed_output=None, usage=usage())
    )
    assert reader_with(refused).read(gray).warning == "llm_refused"
    request = httpx2.Request("POST", "https://api.anthropic.com/v1/messages")
    err = anthropic.RateLimitError(
        "slow down", response=httpx2.Response(429, request=request), body=None
    )
    assert reader_with(FakeMessages(error=err)).read(gray).warning == "llm_rate_limited"
    conn = anthropic.APIConnectionError(request=request)
    assert reader_with(FakeMessages(error=conn)).read(gray).warning == "llm_unreachable"
    assert NoReader().read(gray).warning == "llm_unavailable"
