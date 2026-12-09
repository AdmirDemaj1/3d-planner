"""FastAPI entry point. Only the NestJS API may call this service."""

import json
import logging
import queue
import threading
from collections.abc import Iterator
from typing import Annotated, Literal

import anthropic
import sentry_sdk
from fastapi import Depends, FastAPI
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from . import __version__
from .assistant.agent import AssistantLlm, NoAssistant
from .assistant.workspace import AssistantRequest
from .auth import ServiceAuth
from .config import Settings, get_settings
from .designer.graph import design
from .designer.llm import ClaudeDesignerLlm, DesignerLlm, NoLlm
from .designer.models import DesignRequest

log = logging.getLogger(__name__)


def get_designer_llm(settings: Annotated[Settings, Depends(get_settings)]) -> DesignerLlm:
    if not settings.llm_available or settings.anthropic_api_key is None:
        return NoLlm()
    client = anthropic.Anthropic(
        api_key=settings.anthropic_api_key.get_secret_value(), timeout=90.0, max_retries=2
    )
    return ClaudeDesignerLlm(client, settings.designer_llm_model)


def get_assistant(
    settings: Annotated[Settings, Depends(get_settings)],
) -> AssistantLlm | NoAssistant:
    if not settings.llm_available or settings.anthropic_api_key is None:
        return NoAssistant()
    client = anthropic.Anthropic(
        api_key=settings.anthropic_api_key.get_secret_value(), timeout=90.0, max_retries=2
    )
    return AssistantLlm(client, settings.designer_llm_model)


def _assistant_events(
    request: AssistantRequest, agent: AssistantLlm | NoAssistant
) -> Iterator[bytes]:
    """Streams reply text deltas and tool steps, then the reply and the diff (NDJSON)."""
    events: queue.Queue[dict[str, object] | None] = queue.Queue()

    def run() -> None:
        try:
            result = agent.run(request, events.put)
            usage = agent.usage.out()
            events.put(
                {
                    "type": "result",
                    "result": {
                        **result.model_dump(by_alias=True),
                        "llm": usage.model_dump(by_alias=True) if usage else None,
                    },
                }
            )
        except Exception:
            log.exception("assistant failed")
            events.put(
                {"type": "error", "code": "ASSISTANT_FAILED", "message": "The assistant failed."}
            )
        finally:
            events.put(None)

    threading.Thread(target=run, daemon=True).start()
    while (event := events.get()) is not None:
        yield (json.dumps(event) + "\n").encode()


def _design_events(request: DesignRequest, llm: DesignerLlm) -> Iterator[bytes]:
    """Runs the graph in a thread and streams its progress, then the result (NDJSON)."""
    events: queue.Queue[dict[str, object] | None] = queue.Queue()

    def run() -> None:
        try:
            result = design(
                request,
                llm,
                lambda stage, p: events.put({"type": "progress", "stage": stage, "progress": p}),
            )
            events.put({"type": "result", "result": result.model_dump(by_alias=True)})
        except Exception:
            log.exception("design failed")
            events.put(
                {
                    "type": "error",
                    "code": "DESIGN_FAILED",
                    "message": "The design could not be made.",
                }
            )
        finally:
            events.put(None)

    threading.Thread(target=run, daemon=True).start()
    while (event := events.get()) is not None:
        yield (json.dumps(event) + "\n").encode()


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

    @app.post("/internal/design", tags=["internal"], dependencies=[ServiceAuth])
    def design_room(
        request: DesignRequest, llm: Annotated[DesignerLlm, Depends(get_designer_llm)]
    ) -> StreamingResponse:
        """The AI designer for one room. NDJSON: progress per agent step, then three proposals
        (budget, balanced, premium) of real, in-stock products that fit, with reasons."""
        return StreamingResponse(_design_events(request, llm), media_type="application/x-ndjson")

    @app.post("/internal/assistant", tags=["internal"], dependencies=[ServiceAuth])
    def assistant(
        request: AssistantRequest,
        agent: Annotated[AssistantLlm | NoAssistant, Depends(get_assistant)],
    ) -> StreamingResponse:
        """One chat turn in the planner. NDJSON: text deltas and tool steps, then the reply and a
        diff of proposed changes (add, remove, replace, move) for the shopper to preview."""
        return StreamingResponse(
            _assistant_events(request, agent), media_type="application/x-ndjson"
        )

    return app


app = create_app()
