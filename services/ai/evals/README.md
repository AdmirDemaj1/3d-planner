# AI evaluation sets

Evaluation suites live here (plan section 6, testing strategy). Results are written to `results/`.

- `designer.py` — 20 test rooms; AI designs must have zero collisions, blocked doors, stock or
  budget problems (Sprint 10). Runs without an API key (CI-gated); `--llm` uses Claude.
- `assistant.py` — 52 planner chat commands (5 prompt-injection red-team cases) with checks on the
  intended scene diff; target ≥ 90 % (Sprint 11). Calls the Anthropic API (about $2 a run):
  `set -a; source ../../.env; set +a; uv run python evals/assistant.py`.
- Plan recognition and room photo evaluations live in `services/vision/evals/` (Sprints 8–9).

Each suite reports accuracy and, where Claude is used, the LLM cost per job.
