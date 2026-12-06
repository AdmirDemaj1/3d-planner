// Must be imported before anything else (see main.ts) so Sentry's OpenTelemetry
// instrumentation can patch http, express and pg before they load.
import * as Sentry from "@sentry/nestjs";

const dsn = process.env["SENTRY_DSN"];
// Rule 6: never send personal or payment data — the SDK default sends no PII; do not enable it.
if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env["NODE_ENV"] ?? "development",
    release: process.env["APP_VERSION"],
    tracesSampleRate: Number(process.env["SENTRY_TRACES_SAMPLE_RATE"] ?? 0.1),
  });
}
