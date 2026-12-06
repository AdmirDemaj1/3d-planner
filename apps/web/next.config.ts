import path from "node:path";
import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const config: NextConfig = {
  // Self-contained server bundle for the Docker image; trace files from the monorepo root.
  output: "standalone",
  outputFileTracingRoot: path.resolve(process.cwd(), "../.."),
  transpilePackages: ["@homecraft/ui"],
  reactStrictMode: true,
  poweredByHeader: false,
};

export default withNextIntl(config);
