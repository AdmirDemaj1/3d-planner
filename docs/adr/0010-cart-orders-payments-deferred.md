# ADR 0010: Cart and orders without online payments (pay on delivery)

- Status: accepted
- Date: 2026-12-08
- Sprint: 5
- Differs from: plan section 2 and Sprint 5 (Stripe Connect, webhooks, split payouts, payout
  reports)

## Context

The product owner has no Stripe account yet and decided that **online payments come later**.
With a single house vendor (ADR 0008), there is also nothing to split between vendors. Shoppers
must still be able to order.

## Decisions

### Payments

- Checkout uses a **`PaymentProvider` interface** (`apps/api/src/orders/payments`). The only
  provider today is **`pay_on_delivery`**: the courier collects cash or card.
- An order's `paymentStatus` starts `pending` and becomes `paid` when the admin marks it
  delivered.
- "Refund" records a refund made outside the platform (`paid → refunded`, with a note in the
  timeline).
- Adding a card provider later is local to `PaymentProviders`:
  - `start()` returns `{ paymentStatus: "pending", redirectUrl }` for a hosted checkout.
  - A webhook endpoint (idempotent on the provider's event id) sets `paid` or `failed`.
  - `OrderDto.paymentRedirectUrl` already exists for the web app to follow.

### Cart

- One cart per user, or per guest. A guest is identified by a 256-bit token in the httpOnly
  cookie `hc_cart` (`SameSite=Lax`, `Path=/v1`); only its SHA-256 is stored.
- A signed-in request that still carries the guest cookie **merges** the guest cart into the
  user's (quantities added, capped at 99) and clears the cookie.
- Prices, stock and availability are always **live**. Each line reports `price_changed`,
  `insufficient_stock`, `out_of_stock` or `unpublished`; checkout is blocked while any line
  except `price_changed` has an issue.
- Cookie-based mutations are refused from untrusted `Origin`s (`TrustedOriginGuard`), in addition
  to SameSite.
- `POST /v1/cart/items/bulk` adds many items at once and reports skipped ones. "Add whole design
  to cart" (Sprint 7) will use it.

### Checkout and orders

- **Signed-in users only.** A guest cart is merged at sign-in, so nothing is lost.
- **Idempotency:** the `Idempotency-Key` header is required. `(userId, key)` is unique, so a retry
  or double-click returns the same order.
- **Price-change guard:** the client sends `expectedTotalMinor`, and a different total fails with
  409 `PRICE_CHANGED` so the shopper reviews it.
- **Stock reservation:** one transaction runs a conditional decrement
  (`UPDATE … SET stock = stock - q WHERE stock >= q`) per line. Two shoppers cannot buy the last
  unit; one gets 409 `OUT_OF_STOCK` (integration-tested with concurrent checkouts). Cancelling
  restores stock.
- **Snapshots:** order items copy the title, variant, SKU, price and W/D/H, so later catalog edits
  never change past orders. Each item keeps `vendorId`, so orders can be split per vendor if
  multi-vendor returns.
- **Status workflow:** `placed → confirmed → shipped → delivered`, plus `cancelled` from placed or
  confirmed. Shoppers may cancel only while `placed`.
  - Every change is atomic, appends to the order timeline (`order_events`), is audited, and
    emails the customer (English or Arabic).
- **Delivery fee:** platform settings `checkout.deliveryFeeMinor` (AED 99) and
  `checkout.freeDeliveryThresholdMinor` (AED 2,000). UAE delivery only, by emirate.
- **Order numbers** come from a Postgres sequence: `HC-001001`, …
- Other people's orders return **404**, not 403, so order numbers cannot be probed.

## Consequences

- No payment data passes through HomeCraft, so there is no PCI scope for now.
- Stock is reserved at checkout, not when items are added to the cart. A cart can therefore show
  "only N left" after someone else buys.
