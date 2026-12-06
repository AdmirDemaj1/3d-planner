"""FastAPI entry point. Only the NestJS API may call this service."""

from typing import Literal

import sentry_sdk
from fastapi import FastAPI
from pydantic import BaseModel

from . import __version__
from .auth import ServiceAuth
from .config import get_settings


class Health(BaseModel):
    status: Literal["ok"]
    service: str
    version: str


class Ping(BaseModel):
    ok: bool


def create_app() -> FastAPI:
    settings = get_settings()
    # Rule 6: the SDK sends no personal data by default; do not enable PII options.
    if settings.sentry_dsn:
        sentry_sdk.init(
            dsn=settings.sentry_dsn,
            environment=settings.env,
            release=settings.app_version,
            traces_sample_rate=settings.sentry_traces_sample_rate,
        )

    is_prod = settings.env == "production"
    app = FastAPI(
        title="HomeCraft AI service",
        version=__version__,
        docs_url=None if is_prod else "/docs",
        redoc_url=None,
        openapi_url=None if is_prod else "/openapi.json",
    )

    @app.get("/health", response_model=Health, tags=["health"])
    def health() -> Health:
        """Unauthenticated liveness probe for the orchestrator."""
        return Health(status="ok", service="ai", version=settings.app_version)

    @app.get("/internal/ping", response_model=Ping, tags=["internal"], dependencies=[ServiceAuth])
    def ping() -> Ping:
        """Authenticated probe: NestJS readiness uses it to verify the shared token."""
        return Ping(ok=True)

    return app


app = create_app()
