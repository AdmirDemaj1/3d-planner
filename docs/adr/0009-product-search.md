# ADR 0009: Product search with one document per variant

- Status: accepted
- Date: 2026-12-08
- Sprint: 4
- Differs from: plan section 2 (search indexing via BullMQ), which is done in-process for now

## Context

Shoppers filter by size and price together, for example "sofas, width 180–220 cm, under AED 3,000"
(the Sprint 4 acceptance check). A product's variants differ in both. If a product had one search
document holding every variant's widths and prices, a product with a 260 cm sofa at AED 2,500 and
a 200 cm sofa at AED 3,200 would match, even though no single sofa does.

## Decision

- **Meilisearch index `products` holds one document per variant** of a **published** product.
  Each document carries the product's fields (titles, category, tags, colours, materials, first
  image) plus the variant's price, stock, W/D/H in mm and has-3D flag.
- **Every filter applies to one document**, so all conditions hold for the same variant. Searches
  use `distinct: productId` to return one hit per product. The hit is the best-matching variant,
  and its price and size are shown on the card.
- Facet counts are per variant. This is acceptable for the filter UI.
- Filters are built only from validated, typed parameters. List values are `JSON.stringify`-quoted
  so user input cannot change the filter expression (unit-tested).
- The API owns indexing:
  - every catalog write (product, variant, media, model activation, status) re-indexes that
    product
  - unpublishing removes it from the index
  - on startup the index is created and configured, and rebuilt if empty
  - `POST /v1/admin/search/reindex` rebuilds it on demand
- Indexing calls are made in-process and never fail the request. Meilisearch queues them, and
  tasks on one index run in order. A BullMQ job is not needed at single-vendor scale; revisit for
  bulk imports.
- The browser never talks to Meilisearch: `GET /v1/products` sits in front of it, with
  `Cache-Control: public, max-age=60, stale-while-revalidate=300`.
- Typo tolerance is on by default (Meilisearch: 1 typo for words of 5+ letters), and off for SKUs.

## Consequences

- An index document is about one row per variant: cheap, and rebuilt in seconds at current scale.
- The storefront URL uses human units (`minW=180&maxPrice=3000`, in cm and AED). The web app
  converts them to mm and fils in exactly one place (`apps/web/src/lib/search-params.ts`).
