# Open questions

Rule 8: when a requirement is unclear, record it here and carry on with the most reasonable
reading. Each question shows the assumption currently in use.

| #   | Question                                                                                                                 | Current assumption                                                   | Blocks                                                      |
| --- | ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- | ----------------------------------------------------------- |
| Q1  | Is the UAE the launch market (English + Arabic RTL, AED)?                                                                | Yes. en + ar are wired, `/en` and `/ar` URLs, and en is the default. | Sprint 4 pricing, Sprint 5 tax/fees                         |
| Q2  | Which GitHub org/repo will host the code?                                                                                | Local git repo only. CI is written but has not run on GitHub yet.    | Sprint 0 acceptance "CI green on an empty PR"               |
| Q3  | Staging and production platform: cloud, region (UAE data residency?), container registry, domain?                        | Not chosen. The `deploy-staging` CI job is a disabled placeholder.   | Sprint 0 acceptance "health endpoints reachable on staging" |
| Q4  | Production object storage (AWS S3 `me-central-1`, Cloudflare R2, other)?                                                 | Any S3-compatible service; the code reads only `S3_*` env vars.      | Sprint 2 signed upload URLs in staging                      |
| Q5  | Sentry org/project and DSNs; Grafana stack for metrics and traces?                                                       | Disabled until `SENTRY_DSN` is set.                                  | Observability on staging                                    |
| Q6  | Is Stripe Connect available for the vendors' countries (UAE entity)?                                                     | Assumed yes, per the plan.                                           | Sprint 5                                                    |
| Q7  | Who reviews Arabic copy? The 21 category names and UI strings in `apps/web/messages/ar.json` are machine-quality drafts. | Ship as drafts, mark for native review.                              | Sprint 4 visual review, Sprint 14 copy review               |
| Q8  | Brand: name ("HomeCraft"), logo, colours, Arabic and Latin typefaces?                                                    | Placeholder tokens in `globals.css`, system fonts.                   | Sprint 4 storefront polish                                  |
| Q9  | Should Arabic URLs also use Arabic slugs (e.g. `/ar/c/الإضاءة`)?                                                         | No. Slugs stay ASCII and only the UI text is translated.             | Sprint 4 SEO                                                |
