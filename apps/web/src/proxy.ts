import createMiddleware from "next-intl/middleware";
import { routing } from "./i18n/routing";

// Next 16 "proxy" (formerly middleware): detects the locale and redirects / → /en or /ar.
export default createMiddleware(routing);

export const config = {
  // Skip API routes, Next internals and files with an extension (images, models, …).
  matcher: ["/((?!api|_next|_vercel|.*\\..*).*)"],
};
