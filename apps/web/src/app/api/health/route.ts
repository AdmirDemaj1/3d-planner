// Web liveness endpoint for load balancers and the Playwright web server check.
export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({
    status: "ok",
    service: "web",
    version: process.env["APP_VERSION"] ?? "0.0.0-dev",
  });
}
