# ADR 0006: Observability baseline: Sentry SDKs as the OpenTelemetry layer

- Status: accepted (partial; see Consequences)
- Date: 2026-12-06
- Sprint: 0

## Context

Section 2 asks for OpenTelemetry traces across NestJS and Python, Sentry for errors, and
Prometheus and Grafana for metrics. No Sentry project, Grafana stack or collector exists yet.

## Decision

- The NestJS API loads `@sentry/nestjs` from `src/instrument.ts`, before any other import. The
  SDK is built on OpenTelemetry and auto-instruments http, express, Nest and pg. The global
  exception filter reports 5xx errors.
- The Python service initialises `sentry-sdk[fastapi]`.
- Both are switched off unless `SENTRY_DSN` is set, so local development and CI send nothing.
- No personal data is sent; the SDK defaults are kept (rule 6).
- Every API response carries an `x-request-id`, which also appears in error bodies.

## Consequences / still to do

- Web (Next.js) Sentry is not wired yet. Add `@sentry/nextjs` once a DSN exists.
- An OTLP exporter to a collector (Grafana Tempo or similar) and Prometheus metrics endpoints
  are deferred until the staging platform is chosen (open question Q3).
