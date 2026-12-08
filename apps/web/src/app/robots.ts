import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/server-api";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        // Private areas and thin pages stay out of the index.
        disallow: [
          "/*/account",
          "/*/admin",
          "/*/vendor",
          "/*/planner",
          "/*/sign-in",
          "/*/sign-up",
          "/*/search",
          "/*/cart",
          "/*/checkout",
          "/*/orders",
        ],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
