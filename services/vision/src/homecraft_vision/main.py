"""FastAPI entry point. Only the NestJS API may call this service (rule 3)."""

from __future__ import annotations

import json
import logging
from collections.abc import Iterator
from typing import Annotated, Literal

import anthropic
import sentry_sdk
from fastapi import Depends, FastAPI, File, HTTPException, Request, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from . import __version__
from .auth import ServiceAuth
from .config import Settings, get_settings
from .llm import ClaudePlanReader, NoReader, PlanReader
from .models import RecognizedPlan
from .pipeline import Progress, recognize
from .raster import PlanImageError
from .room_photos import (
    MAX_PHOTOS,
    ClaudeStyleReader,
    NoStyleReader,
    RoomPhotosResult,
    StyleReader,
    analyze,
)

log = logging.getLogger(__name__)


class Health(BaseModel):
    status: Literal["ok"]
    service: str
    version: str


def get_reader(settings: Annotated[Settings, Depends(get_settings)]) -> PlanReader:
    if not settings.llm_available or settings.anthropic_api_key is None:
        return NoReader()
    client = anthropic.Anthropic(
        api_key=settings.anthropic_api_key.get_secret_value(), timeout=120.0, max_retries=2
    )
    return ClaudePlanReader(client, settings.vision_llm_model)


def get_style_reader(settings: Annotated[Settings, Depends(get_settings)]) -> StyleReader:
    if not settings.llm_available or settings.anthropic_api_key is None:
        return NoStyleReader()
    client = anthropic.Anthropic(
        api_key=settings.anthropic_api_key.get_secret_value(), timeout=120.0, max_retries=2
    )
    return ClaudeStyleReader(client, settings.vision_llm_model)


def _room_events(photos: list[bytes], reader: StyleReader) -> Iterator[bytes]:
    try:
        for event in analyze(photos, reader):
            if isinstance(event, Progress):
                line = {"type": "progress", "stage": event.stage, "progress": event.progress}
            elif isinstance(event, RoomPhotosResult):
                line = {"type": "result", "result": event.model_dump(by_alias=True)}
            yield (json.dumps(line) + "\n").encode()
    except PlanImageError as error:
        yield (
            json.dumps({"type": "error", "code": error.code, "message": str(error)}) + "\n"
        ).encode()
    except Exception:
        log.exception("room photo analysis failed")
        err = {"type": "error", "code": "ANALYSIS_FAILED", "message": "Analysis failed."}
        yield (json.dumps(err) + "\n").encode()


def _events(data: bytes, reader: PlanReader) -> Iterator[bytes]:
    """NDJSON: progress lines, then one result or error line."""
    try:
        for event in recognize(data, reader):
            if isinstance(event, Progress):
                line = {"type": "progress", "stage": event.stage, "progress": event.progress}
            elif isinstance(event, RecognizedPlan):
                line = {"type": "result", "result": event.model_dump(by_alias=True)}
            yield (json.dumps(line) + "\n").encode()
    except PlanImageError as error:
        yield (
            json.dumps({"type": "error", "code": error.code, "message": str(error)}) + "\n"
        ).encode()
    except Exception:  # an unexpected failure must still end the stream with an error line
        log.exception("plan recognition failed")
        err = {"type": "error", "code": "RECOGNITION_FAILED", "message": "Recognition failed."}
        yield (json.dumps(err) + "\n").encode()


def create_app() -> FastAPI:
    settings = get_settings()
    if settings.sentry_dsn:
        sentry_sdk.init(
            dsn=settings.sentry_dsn, environment=settings.env, release=settings.app_version
        )

    is_prod = settings.env == "production"
    app = FastAPI(
        title="HomeCraft vision service",
        version=__version__,
        docs_url=None if is_prod else "/docs",
        redoc_url=None,
        openapi_url=None if is_prod else "/openapi.json",
    )

    @app.get("/health", response_model=Health, tags=["health"])
    def health() -> Health:
        return Health(status="ok", service="vision", version=settings.app_version)

    @app.post("/internal/recognize-plan", tags=["internal"], dependencies=[ServiceAuth])
    async def recognize_plan(
        request: Request, reader: Annotated[PlanReader, Depends(get_reader)]
    ) -> StreamingResponse:
        """Body: the raw PNG, JPEG or PDF bytes. Response: NDJSON progress events and the
        result (`RecognizedPlan`, pixel coordinates of the returned processed image)."""
        data = await request.body()
        if not data:
            raise HTTPException(400, {"code": "EMPTY_BODY", "message": "No file sent."})
        if len(data) > settings.max_upload_bytes:
            raise HTTPException(413, {"code": "FILE_TOO_LARGE", "message": "File too large."})
        return StreamingResponse(_events(data, reader), media_type="application/x-ndjson")

    @app.post("/internal/analyze-room-photos", tags=["internal"], dependencies=[ServiceAuth])
    async def analyze_room_photos(
        photos: Annotated[list[UploadFile], File()],
        reader: Annotated[StyleReader, Depends(get_style_reader)],
    ) -> StreamingResponse:
        """Multipart `photos` (1–6 JPEG/PNG/WebP of one room). NDJSON: progress, then per-photo
        cameras (with the processed image the user taps on) and an optional style profile."""
        if not 1 <= len(photos) <= MAX_PHOTOS:
            raise HTTPException(400, {"code": "PHOTO_COUNT", "message": "Send 1 to 6 photos."})
        data: list[bytes] = []
        for photo in photos:
            body = await photo.read()
            if len(body) > settings.max_upload_bytes:
                raise HTTPException(413, {"code": "FILE_TOO_LARGE", "message": "Photo too large."})
            data.append(body)
        return StreamingResponse(_room_events(data, reader), media_type="application/x-ndjson")

    return app


app = create_app()
