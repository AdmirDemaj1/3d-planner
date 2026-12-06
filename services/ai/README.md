# services/ai

Python FastAPI service for agents (LangGraph, Sprint 10+), the layout solver and embeddings.
Only the NestJS API calls it, authenticated with `Authorization: Bearer $AI_SERVICE_TOKEN`.

```bash
uv sync                      # install (Python 3.13)
uv run uvicorn homecraft_ai.main:app --reload --port 8000
uv run pytest                # tests (shares fixtures with packages/geometry)
uv run ruff check . && uv run ruff format --check . && uv run mypy
```
