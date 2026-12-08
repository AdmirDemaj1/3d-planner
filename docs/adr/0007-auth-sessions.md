# ADR 0007: Auth sessions: in-memory access JWT + rotating httpOnly refresh cookie

- Status: accepted
- Date: 2026-12-08
- Sprint: 1

## Context

Section 2 specifies "JWT access + refresh tokens, OAuth (Google, Apple), RBAC". This ADR records
how those pieces fit together, so later sprints (cart merge on login, vendor portal and admin
features) build on one model.

## Decision

**Access token**

- An HS256 JWT signed with `JWT_ACCESS_SECRET`. It lives 15 minutes (`ACCESS_TOKEN_TTL_SECONDS`).
- Claims: `sub`, `roles` (effective roles) and `vid` (the approved vendor id, or null).
- The browser keeps it **in memory only**, never in localStorage.

**Refresh token**

- 256 random bits, stored as a SHA-256 hash in `refresh_tokens`.
- Delivered as an `hc_rt` cookie: `HttpOnly`, `SameSite=Lax`, `Path=/v1/auth`, and `Secure` in
  staging and production.
- **Rotated on every use.** A rotated token presented again **within 30 s** gets a fresh token in
  the same family ("rotation overlap"). This covers two tabs, and a reload that aborted the
  response carrying the new cookie. **Later** reuse revokes the whole family and writes
  `auth.refresh_reuse_detected` to the audit log. A failed refresh never clears the cookie, so a
  losing concurrent request cannot delete the winner's fresh cookie (updated in Sprint 4, after
  repeated e2e runs exposed both races).
- Refresh and logout also reject requests whose `Origin` is not in `WEB_ORIGIN` (CSRF defence in
  depth, on top of SameSite).

**Effective roles**

- `users.roles` holds the global roles (shopper, admin).
- A vendor role (`vendor_admin` or `vendor_staff`) is added only while the user's vendor is
  `approved`. `vendor_admin` implies `vendor_staff`.
- Approval takes effect at the next refresh: the web app refreshes on every page load.
- **Suspension takes effect immediately.** Vendor endpoints re-check membership and status in the
  database, not just the token.

**Guards**

- A global `AuthGuard` requires a valid token everywhere except routes marked `@Public()`.
- A global `RolesGuard` enforces `@Roles(...)`.
- Anonymous users get 401; signed-in users without the role get 403 (the Sprint 1 acceptance
  check).

**Passwords**

- Argon2id (19 MiB, t=2, p=1).
- Policy: 10–128 characters, with no composition rules (NIST 800-63B).
- Sign-in costs the same time for unknown emails (dummy hash), and the error message does not
  reveal whether the account exists.

**OAuth**

- The client obtains an ID token (Google Identity Services or Sign in with Apple JS) and posts it
  to `/v1/auth/oauth/{provider}`.
- The API verifies it against the provider's JWKS, with our client id as the audience, and
  requires a provider-verified email.
- It links to an existing account with the same email, or creates one.
- A provider is switched off until its client id is set.

**Rate limiting**

- 20 requests per minute per IP (`AUTH_RATE_LIMIT_PER_MINUTE`) on register, login, password reset
  and OAuth.
- Refresh, logout and the provider list are exempt.

## Consequences

- No server-side session store is needed for access checks; revocation takes at most 15 minutes,
  except for vendor suspension, which is immediate.
- The web app needs no Next.js server-side auth. Protected pages are client-gated for UX, and the
  API enforces everything.
- When the API and web move to separate production domains, they must stay **same-site** (for
  example `api.homecraft.ae` and `homecraft.ae`) for the SameSite=Lax cookie to be sent.
