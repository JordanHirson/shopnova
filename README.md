# ShopNova

[![CI](https://github.com/JordanHirson/shopnova/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/JordanHirson/shopnova/actions/workflows/ci.yml)

**E-commerce SaaS MVP.**

ShopNova is a modern e-commerce platform built with Next.js (App Router), TypeScript, Tailwind CSS, Prisma, PostgreSQL, Clerk, and shadcn/ui.

## Stack

- **Framework:** Next.js (App Router)
- **Language:** TypeScript
- **Styling:** Tailwind CSS v4 + shadcn/ui Base UI
- **Database:** PostgreSQL (pgvector is not used by the MVP; it is a post-MVP roadmap item)
- **Database ORM:** Prisma 7
- **Authentication:** Clerk
- **Forms:** React Hook Form + Zod

## Local Development Setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Create a `.env.local` from `.env.example` and configure the required environment variables:

   - `DATABASE_URL` — PostgreSQL connection string to the **production** hosted database (e.g. `postgresql://USER:PASSWORD@HOST:PORT/DATABASE?sslmode=require`). Get it from Neon or Supabase. Production data lives only in this hosted database; the connection string exists ONLY in environment variables — never commit it.
   - `TEST_DATABASE_URL` — connection string to a **separate** database (Neon branch or separate Supabase project) used for tests. Never point this at the production database.
   - `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` — from your Clerk application
   - `CLERK_SECRET_KEY` — from your Clerk application (also used by `npm run set-admin`)

   Optional, for real payment gateway testing:

   - `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`
   - `PAYFAST_MERCHANT_ID`, `PAYFAST_MERCHANT_KEY`, `PAYFAST_PASSPHRASE`, `PAYFAST_TEST_MODE`

   Optional:

   - `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` — Upstash Redis for production cart persistence (see [Cart Persistence](#cart-persistence) below). When both are set, carts are stored in Redis with a 30-day TTL. When unset in development, the cart falls back to an in-memory store. **In production these are required** — ShopNova will not silently fall back to an in-memory cart.
   - `TEST_PAYMENT_SECRET` — override for the local mock payment gateway
   - `BOBGO_API_KEY` + `BOBGO_TEST_MODE` — Bob Go live courier for real shipping quotes (see [Shipping](#shipping)); currently unset in the deployed app (see the deployment status note there)
   - `YOCO_SECRET_KEY` + `YOCO_WEBHOOK_SECRET` — Yoco hosted Checkout (SA)
   - `STITCH_CLIENT_ID` + `STITCH_CLIENT_SECRET` + `STITCH_WEBHOOK_SECRET` — Stitch Pay By Bank (SA)
   - `OPENAI_API_KEY` (or `AI_API_KEY`) + optional `AI_BASE_URL` + `AI_MODEL` — AI product generation and insights (see [AI Features](#ai-features)). When unset, deterministic mock generators run so the demo always succeeds offline.
   - `NEXT_PUBLIC_SENTRY_DSN` — Sentry project DSN for error monitoring (see [Error Monitoring (Sentry)](#error-monitoring-sentry)). When unset, the SDK sends nothing.
   - `SENTRY_AUTH_TOKEN` — server-only Sentry auth token used at build time to upload source maps (never commit it; set it in CI/Vercel)

3. Apply the Prisma schema and generate the client:

   ```bash
   npx prisma migrate deploy   # Creates the full schema on a new database
   npx prisma generate         # Generate the Prisma Client
   ```

   Already have a development database from before this change? Mark the baseline
   migration as applied instead of re-creating tables:

   ```bash
   npx prisma migrate resolve --applied 20260901000000_init
   ```

   From then on, make every schema change with `npx prisma migrate dev`
   (not `npx prisma db push`).

4. Seed demo data:

   ```bash
   npm run db:seed
   ```

   Optionally, seed demo customers and orders (for the dashboard, AI insights, and abandonment feed):

   ```bash
   npm run db:seed-orders
   ```

5. Start the dev server:

   ```bash
   npm run dev
   ```

   Open [http://localhost:3000](http://localhost:3000).

## Hosted Database (Production & Tests)

ShopNova uses a hosted PostgreSQL database for production data (Neon or Supabase free tier). The connection string lives **only** in environment variables — never committed to git.

1. **Production database.** Create a project in Neon (or Supabase). Copy its **direct** connection string (port 5432, `?sslmode=require` — Prisma migrations need a direct TCP connection, not the pooled/HTTP endpoint) into `DATABASE_URL` in your `.env.local` (local dev) and in your production host's environment variables (e.g. Vercel project settings → Environment Variables). Do not commit `.env.local` (it is gitignored).

2. **Test database.** Create a **separate** database — a Neon branch named `test`, or a separate free Supabase project. Copy its connection string into `TEST_DATABASE_URL`. Never point `TEST_DATABASE_URL` at the production database.

3. **Apply migrations + seed (production).**
   ```bash
   npx prisma migrate deploy   # Applies prisma/migrations to the hosted production DB
   npx prisma generate         # Generate the Prisma Client
   npm run db:seed             # Seed demo store, categories, products, inventory
   npm run db:seed-orders      # Optional: demo customers + orders
   ```

4. **Apply migrations + seed (tests).** Point `DATABASE_URL` at the test database, then run the same commands. On Windows PowerShell:
   ```powershell
   $env:DATABASE_URL=$env:TEST_DATABASE_URL
   npx prisma migrate deploy
   npx prisma generate
   npm run db:seed
   ```
   Or Bash: `DATABASE_URL="$TEST_DATABASE_URL" npx prisma migrate deploy && npx prisma generate && npm run db:seed`

   The existing unit tests (`npm test`) are pure logic tests with fakes — they do **not** touch a live database, so they need no `DATABASE_URL`.

## Continuous Integration (GitHub Actions)

GitHub Actions runs the CI workflow ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) on every push and every pull request. The `master` branch is protected, so a pull request cannot merge unless the `CI` check passes.

The workflow runs `npm ci`, generates the Prisma client, then runs `npx tsc --noEmit`, `npm run lint`, `npm test`, and `npx next build` with placeholder build-time environment variables. The deployable Vercel environment is not affected.

## Tests

```bash
npm test
```

Runs the cart, checkout, payment, customer-account, admin, product-search, and shipping business logic + webhook verification unit tests using Node's native test runner (399 tests). Covers VAT, shipping, order totals, inventory validation, payment provider selection, authoritative-amount and currency guards, the local mock-payment gate, Stripe/PayFast/Test webhook signature verification, the shared Standard Webhooks verifier (Yoco `webhook-*` + Stitch/Svix `svix-*` signatures: valid/invalid/missing signatures, wrong secret, replay/timestamp tolerance, key rotation, malformed headers, body-size guard, header-prefix isolation), Yoco + Stitch provider behavior (Yoco checkout creation contract; Stitch `clientPaymentInitiationRequestCreate` GraphQL request/response contract — endpoint, Bearer auth, `Idempotency-Key`, `amount.quantity` in major units/Rand, `externalReference` = intent id, reference clamping, `redirect_uri`/`failure_redirect_uri` appending, GraphQL `errors[]`, missing id/url, refuses-when-not-configured; `centsToStitchMajorUnits`/`majorUnitsToCents` round-trip, `stitchReference`, `buildStitchRedirectUrl`; webhook event parsing, failed/pending states, wrong-provider intents, duplicate idempotency keys, malformed responses, the provider-match boundary), Clerk/customer association, order-ownership authorization, admin role matching, admin order-status rules (PENDING/REFUNDED rejected to preserve payment security), storefront product search (name/description/sku/category matching, case-insensitive, partial matches, archived exclusion, empty/invalid queries, ordering, limits), the Redis cart store (write/read round trip, update, remove, clear, empty/missing, TTL configuration, serialization/deserialization, shopper isolation, configuration detection, production config failure, credential-free error handling), and the shipping provider abstraction (provider contract, quote normalization, provider selection, successful quote, provider failure, invalid/malformed responses, missing configuration, currency mismatch, shipping-cost calculation, checkout total integration, protection against client-supplied shipping manipulation). No real payment, Redis, or courier credentials are required — provider adapters are tested with mock credentials and real signature math, the Redis cart store is tested with a fake `RedisLike` client, and the shipping registry is tested with a `FakeShippingProvider` + extracted pure helpers.

A small loader shim (`scripts/test-register.mjs`) maps the `server-only` marker package to an empty module so payment provider modules can be imported by the test runner outside a React server context.

## Payments

ShopNova uses hosted payment UIs so raw card data never touches the server (PCI-DSS SAQ A scope).

- **Stripe** — hosted Checkout Sessions for international orders. Webhook signature verified with `STRIPE_WEBHOOK_SECRET`.
- **PayFast** — hosted form as the default for South African orders, with the sandbox/production endpoint selected by `PAYFAST_TEST_MODE`. Local development redirects to the built-in `/checkout/test-pay` simulation page; a deployed build in sandbox mode redirects to the real `sandbox.payfast.co.za` form (the simulation page is gated off in production). All `PAYFAST_*` values are trimmed, so a trailing CRLF pasted into a hosting dashboard cannot silently select the live endpoint. ITN callback verified with `PAYFAST_PASSPHRASE`. The signature follows PayFast's documented payment-form algorithm — `key=urlencode(value)` pairs in the order the fields are submitted (PayFast's documented attribute order, e.g. `email_address` before `m_payment_id`) with `&passphrase=urlencode(passphrase)` appended (empty values skipped, passphrase optional). All three details are required: URL-encoded values, the passphrase at the end, and submission order. Alphabetical sorting belongs to PayFast's API (JSON) integration; sorting the form fields makes PayFast reject every payment with "Generated signature does not match submitted signature". The ITN callback is verified differently: PayFast hashes the whole notification payload in the order it posts it, **including empty optional fields** (`custom_str1=`, `item_description=`, `name_first=`), so the ITN check hashes every posted field (`signPayFastNotification`) while the payment form skips empty values it never sends. **Live-sandbox-verified (14 December 2026):** the deployed app's signed form is accepted by `sandbox.payfast.co.za` (302 redirect to its payment page), the sandbox completes the payment, and the ITN confirms the order. The sandbox uses PayFast's published test merchant (`PAYFAST_MERCHANT_ID=10004002`, `PAYFAST_MERCHANT_KEY=q1cd2rdny4a53`, `PAYFAST_PASSPHRASE=payfast`); the older no-passphrase test pair `10000100` / `46f0cd694581a` is now rejected by the sandbox with that same signature mismatch.
- **Yoco** — hosted Checkout API (`payments.yoco.com/api`) for South African orders. Webhook verified with the Standard Webhooks scheme (`webhook-*` headers, `YOCO_WEBHOOK_SECRET`). Implemented per the official public API contract and unit-tested against real signature math; **not** exercised against the live Yoco API (no credentials in this environment), so it is not marked production-verified. Registered and selectable behind the abstraction when `YOCO_SECRET_KEY` + `YOCO_WEBHOOK_SECRET` are set; checkout routing still defaults to PayFast (SA) / Stripe (international).
- **Stitch** — hosted payment-initiation via the official `clientPaymentInitiationRequestCreate` GraphQL mutation (`POST https://api.stitch.money/graphql`, Bearer client token via the OAuth 2.0 client-credentials flow with the `client_paymentrequest` scope, `Idempotency-Key` header). The mutation sends `amount.quantity` in MAJOR units (Rand) with `externalReference` set to the CheckoutIntent id (webhook correlation key), `payerReference`/`beneficiaryReference` clamped to the documented limits, `payerInformation.payerId`, and `expireAt`; the response `paymentInitiationRequest { id url }` provides the hosted url (with `redirect_uri`/`failure_redirect_uri` appended). Webhook verified with Svix/Standard Webhooks (`svix-*` headers, `STITCH_WEBHOOK_SECRET`). Implemented per the official public API contract and unit-tested against real signature math (mocked `fetch`); **not** exercised against the live Stitch sandbox (no credentials in this environment), so it is not marked production-verified. Registered and selectable behind the abstraction when `STITCH_CLIENT_ID` + `STITCH_CLIENT_SECRET` + `STITCH_WEBHOOK_SECRET` are all set; checkout routing still defaults to PayFast (SA) / Stripe (international).
- **Test gateway** — mock provider for local development and automated tests (registered only outside production). Its completion path (`completeTestPaymentAction`, `/checkout/test-pay`) additionally requires that the server is outside production, the checkout intent's provider is `test`, and the intent belongs to the calling shopper.

Orders are created only after a server-verified payment notification. Duplicate webhooks are idempotent. Payment amounts are derived from authoritative server-side values, never client-supplied totals: the gateway's verified charge must match the server-computed intent amount **and** currency, or the notification is rejected. Webhook processing is provider-specific: a verified notification from one gateway cannot complete a `CheckoutIntent` created for a different gateway (enforced in `completePaidIntent` via `isProviderMatch`, in addition to each route being provider-scoped and each adapter verifying its own signature).

Archived products can never be ordered — archived cart lines are marked unavailable, excluded from the cart subtotal, and rejected at checkout.

See `.env.example` for the required environment variables (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `PAYFAST_MERCHANT_ID`, `PAYFAST_MERCHANT_KEY`, `PAYFAST_PASSPHRASE`, `PAYFAST_TEST_MODE`, optional `TEST_PAYMENT_SECRET`, optional `YOCO_SECRET_KEY` + `YOCO_WEBHOOK_SECRET`, optional `STITCH_CLIENT_ID` + `STITCH_CLIENT_SECRET` + `STITCH_WEBHOOK_SECRET`). None are required to run the test suite or to use the local Test gateway.

## Cart Persistence

Carts are stored server-side behind a provider-agnostic `CartStore` interface (`features/cart/cart-store.ts`). The active backend is chosen at runtime:

- **`RedisCartStore`** (`features/cart/redis-cart-store.ts`) — production store backed by **Upstash Redis** (REST API), the guidebook's chosen cache and the recommended Redis provider for Next.js/Vercel serverless. Used when both `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` are set.
- **`MemoryCartStore`** — development-only fallback (in-memory `Map` on `globalThis`) that survives page navigation while the dev server runs. Not production-ready (no cross-instance sharing, no restart survival).

### Configuring Upstash Redis

1. Create a Redis database at [console.upstash.com](https://console.upstash.com/redis).
2. Copy the **REST URL** and **REST Token** from your database page.
3. Add them to `.env.local`:

   ```
   UPSTASH_REDIS_REST_URL=https://<your-db>.upstash.io
   UPSTASH_REDIS_REST_TOKEN=<your-token>
   ```

### Behavior

- **30-day TTL** (`CART_TTL_SECONDS = 60 * 60 * 24 * 30`), refreshed on every cart write via an atomic `SET ... EX` call so an active shopper's cart never expires out from under them.
- **Key design:** `cart:<shopper-id>` — namespaced, per-shopper, no personal data (the shopper id is `user:<clerkUserId>` or `anon:<uuid>`). Carts from different shoppers cannot collide.
- **Serialization:** only the cart data needed by the cart architecture is stored (no full Prisma Product records). Money is stored as the existing number snapshot captured at add-to-cart time; checkout re-reads authoritative prices from PostgreSQL, so the persisted snapshot is display-only. The Upstash client JSON-deserializes values on read, so `deserializeCart` accepts either the stored JSON string or an already-parsed value — otherwise every read would degrade to an empty cart.
- **Production guard:** if production starts without Redis credentials, ShopNova throws a `CartConfigurationError` with an actionable message — it never silently falls back to an in-memory cart (which would silently lose cart persistence). The store is resolved lazily on first use so `next build` does not require credentials at build time.
- **Error handling:** if Redis is unavailable during an operation, `RedisCartStore` throws a `CartStoreError` with a generic, credential-free message (the original driver error is preserved on `cause` for server-side debugging). It never silently pretends the operation succeeded.
- **Concurrency limitation:** cart mutations follow a load → mutate → save cycle. The Redis `SET ... EX` write is atomic, but the read-modify-write window is not — two simultaneous mutations for the same shopper could race (last write wins). This matches the previous in-memory behavior and is acceptable for a single-shopper cart; distributed locking is intentionally not added.

## Shipping

Shipping rates are obtained server-side through a provider-agnostic `ShippingProvider` abstraction (`features/shipping/shipping-provider.ts`), mirroring the payment provider pattern. Checkout business logic never depends on a concrete courier.

- **Abstraction:** `ShippingProvider` interface (`id`, `isConfigured()`, `quote(request)`), `ShippingQuoteRequest`/`ShippingQuote` types, and `ShippingProviderError`. The application depends on the abstraction, not on Bob Go/Aramex/PUDO/The Courier Guy.
- **Pure logic** (`features/shipping/shipping-logic.ts`): destination completeness, address normalization, parcel/request building, `normalizeQuote` (defensive validation of provider responses), `selectCheapestQuote`, and quote↔snapshot round-trip.
- **Registry** (`features/shipping/provider-registry.ts`, server-only): fetches quotes from all configured providers in parallel (`Promise.allSettled`, per the guidebook), validates/normalizes each response, and returns the valid quotes. `getAuthoritativeShippingQuote` returns the cheapest valid quote.
- **Provider strategy:** when one or more live couriers are configured, ONLY live couriers are queried for a South African destination — the deterministic MVP provider is NOT a silent fallback (a failed live quote is never replaced with an arbitrary price). Bob Go ships within South Africa only, so a destination outside South Africa uses the deterministic `MvpShippingProvider` instead of a live courier that cannot serve the lane; this is the documented fallback, not a replacement of a failed live quote. When no live courier is configured, the deterministic `MvpShippingProvider` (free ≥ R50, flat R5 below) is used as the documented deliberate fallback.
- **Server-authoritative quotes:** the client is never authoritative for the shipping rate, provider, quote, or order total. `createCheckoutIntent` obtains the quote from the validated destination, snapshots it on the `CheckoutIntent`, and computes the authoritative total. `completePaidIntent` reuses the snapshotted shipping so the order reproduces exactly what was charged. `getCheckoutSummaryAction` uses the abstraction when a complete destination is supplied; the checkout view re-fetches the summary once the address is filled.
- **Client manipulation prevention:** the checkout form has no shipping-amount field (Zod strips any client-supplied shipping keys); the order total is computed from the server subtotal + server quote rate + server VAT.
- **Failure behavior:** if every configured provider fails or returns no valid quote, checkout surfaces a safe user-facing error and creates no order with an incorrect amount. Forged/malformed provider responses are discarded before influencing a financial calculation.
- **Order snapshot:** `Order.shipping` + `Order.shippingProvider` + `Order.shippingMethod` are captured at order time; historical orders are never retroactively changed when rates change.
- **Live courier status:** **Bob Go** (the guidebook's multi-courier API) is implemented and registered (`features/shipping/couriers/bobgo.ts`) — it is selected only when `BOBGO_API_KEY` is present. It uses the official public REST API (api-docs.bob.co.za): Bearer-token auth, `POST /rates`, sandbox (`https://api.sandbox.bobgo.co.za/v2`) via `BOBGO_TEST_MODE=true` and production (`https://api.bobgo.co.za/v2`) otherwise. It parses every documented response shape (a bare array, `{rates|data|results}`, `{provider_rate_requests[].responses[]}`) and maps each rate to a `ShippingQuote`. Implemented per the official public API contract, unit-tested with mocked `fetch`, and **live-sandbox-verified**: a real non-destructive `POST /rates` to the Bob Go sandbox (Cape Town → Johannesburg, default 1 kg / 30×20×10 cm parcel, ZAR subtotal) returned real ZAR rates that normalized correctly into `ShippingQuote` and flowed through the registry + checkout path (destination gate, `selectCheapestQuote`, snapshot round-trip). No API discrepancy was found; no application code was changed for the live test. NOT marked production-verified (the production base URL has not been exercised). Aramex, PUDO, and The Courier Guy adapters remain pending official API contracts/credentials.
- **Deployment status (14 December 2026):** Bob Go is **not configured in the deployed app** (`BOBGO_API_KEY` is unset) because the sandbox account has no credit — every South African quote failed with `Insufficient funds. Make a payment to top up your account`, which made SA checkout unusable. South African destinations now use the deterministic `MvpShippingProvider`, exactly like destinations outside South Africa. To turn live quotes back on: top up the Bob Go account, set `BOBGO_API_KEY` (plus `BOBGO_TEST_MODE=true` for the sandbox) in the deployment environment, then redeploy. An unfunded or misconfigured live courier still fails SA checkout closed by design — it is never replaced with an arbitrary price.
- **Per-product weight/dimensions:** since Post-MVP #5, the product schema carries nullable per-product `weightGrams` and `lengthCm`/`widthCm`/`heightCm` fields (admin-editable on the product form). The shipping abstraction builds one parcel per purchased unit carrying the product's actual weight/dimensions when present, so a Bob Go live quote now reflects the real goods. Products without physical metadata continue to receive the documented conservative fallback (1 kg / 30×20×10 cm) — the fallback is deterministic and applied per-field. Zero values are treated as "not specified" (fallback); negative and non-integer values are rejected by the product validation schema.
- **Environment variables:** `SHIPPING_ORIGIN_*` (optional, SA defaults) configure the dispatch origin. `BOBGO_API_KEY` (Bearer token) + `BOBGO_TEST_MODE` (sandbox toggle) configure the Bob Go live courier; remaining courier credential variables are documented in `.env.example` as pending placeholders. Courier secrets are server-only and never reach the client. Both Bob Go values are trimmed before use (and `BOBGO_TEST_MODE` is compared case-insensitively), so a value pasted into a hosting dashboard with a trailing newline/CRLF or spaces cannot cause an invalid `Authorization` header or accidentally select the production URL with a sandbox key (HTTP 401 → "We could not get a shipping quote for this destination").

See `.env.example` for the shipping-related variables. None are required to run the test suite or to use the deterministic MVP provider.

## Customer Accounts & Order History

Authenticated customers can view their account and order history at `/account`, `/account/orders`, and `/account/orders/[orderNumber]`. Clerk is the authentication source of truth — there is no second auth system.

- **Clerk ↔ Customer link:** A nullable, unique `Customer.clerkUserId` column associates an authenticated Clerk user with their Customer row. The link is set during checkout when a signed-in shopper completes payment. Guest checkouts are not linked.
- **Security:** Every order query is scoped server-side to the authenticated customer's id. A customer cannot retrieve another customer's order by changing an order number in the URL — foreign orders return `notFound()`, identical to missing ones.
- **Auth checks:** In-page `redirect("/sign-in?redirect_url=...")` is used instead of middleware `auth.protect()` (deprecated in Clerk v7 under Next.js 16).

## Admin Dashboard & Store Management

The admin area lives at `/dashboard/*` and lets the store owner operate ShopNova without touching the database. It is protected server-side on every page and every server action — a normal customer cannot access or invoke admin functionality.

### Granting admin access

An admin is a Clerk user whose `privateMetadata.role === "admin"`. `privateMetadata` is server-only (not forgeable in the browser). Grant or revoke it with:

```bash
npm run set-admin -- <clerkUserId>            # grant admin
npm run set-admin -- <clerkUserId> --remove   # revoke admin
```

This requires `CLERK_SECRET_KEY` in your `.env.local`. You can also set it via the Clerk Dashboard → Users → user → Private metadata → `{ "role": "admin" }`.

### What's included

- **Dashboard (`/dashboard`)** — KPI overview: products, categories, customers, orders, pending orders, low-stock count, and recent orders.
- **Products (`/dashboard/products`)** — create, edit, archive (soft-delete), and restore products. Archiving hides a product from the storefront while keeping historical order records intact (`OrderItem` uses `onDelete: Restrict`). Order lines snapshot the product name and primary image URL at purchase time (`OrderItem.productName`, `productImageUrl`), so completed orders keep showing what was bought even if a product is later renamed or archived.
- **Categories (`/dashboard/categories`)** — create, edit, and delete categories. Deletion is blocked with a clear error when products still reference the category.
- **Inventory (`/dashboard/inventory`)** — view stock levels and low-stock thresholds, update quantities and thresholds.
- **Orders (`/dashboard/orders`, `/dashboard/orders/[orderNumber]`)** — view orders and order details, update fulfillment status. Payment status is read-only and stays webhook-driven — an admin UI action can never mark an order paid or refunded.
- **Customers (`/dashboard/customers`, `/dashboard/customers/[customerId]`)** — view customers and their order history. No auth identifiers are exposed.
- **Federation (`/dashboard/federation`)** — link external stores, import their products with markup, and run syncs (see [Catalog Federation](#catalog-federation)).
- **Settings (`/dashboard/settings`)** — customize the storefront theme and colors (see [Storefront Theming](#storefront-theming)).
- **AI Operations Copilot** (on the order detail page) — AI order triage and one-click fulfilment + courier booking (see [AI Features](#ai-features)).
- **Ask ShopNova** (top-bar button) — conversational AI sales insights (see [AI Features](#ai-features)).
- **Active Carts & Recovery** (on the dashboard home page) — abandoned cart feed with recovery email trigger (see [AI Features](#ai-features)).

### Security

- Every admin page calls `requireAdminOrRedirect()`; every admin server action calls `requireAdmin()` before any data access or mutation.
- Middleware provides a lightweight auth gate (redirect unauthenticated users to sign-in); role authorization happens in-page/server-action because `privateMetadata` is not in the JWT.
- A signed-in non-admin who navigates to `/dashboard` is redirected to `/dashboard/unauthorized`.
- The storefront "Admin" link is a UI convenience only (rendered for admins) — it is not the security boundary.

## Product Search

Shoppers can search the storefront product catalog from a search box in the storefront header. Search results live at `/products?search=<query>` and are URL-addressable (bookmarkable/shareable).

- **What's searched:** product name, description, SKU, and category name — case-insensitive, partial/substring matching.
- **Where it runs:** filtering is performed by PostgreSQL via Prisma (`ILIKE` substring match). The full catalog is never shipped to the browser. Queries are parameterized (no raw SQL).
- **Archived products:** never returned by search (the same `archived: false` filter used by all storefront queries).
- **Results:** ordered by name ascending, capped at 24 results. Reuses the existing product card grid. Shows a "no matches" empty state when nothing matches.
- **Empty/invalid query:** a missing, blank, or over-long `search` param falls back to browsing all products rather than showing a zero-result search.
- **Search UI:** a small form in the storefront header (`components/storefront/search-box.tsx`) with an accessible label and `role="search"`, working on desktop and mobile.
- **Search contract:** the matching behavior is defined in a pure, unit-tested module (`features/search/search-logic.ts`) that the database query mirrors, so the search semantics are verified without needing a live database.

### Advanced search (post-MVP roadmap)

The following are deliberately deferred and not part of the MVP: PostgreSQL full-text search (`tsvector`/`tsquery` + GIN indexes), trigram indexes (`pg_trgm`) for fuzzy/typo-tolerant matching, pgvector semantic/vector search, AI/LLM search, embeddings, personalized search, and catalog federation search. The current `ILIKE` substring implementation is fast and sufficient for the MVP catalog size.

## Storefront Theming

The store owner can customize the storefront's look from the dashboard at `/dashboard/settings` (admin-gated). Changes apply to the storefront immediately after saving.

- **Presets:** three selectable themes — Modern Slate, Warm Artisan, Neon Cyber — each with default primary + accent colors. A custom color picker overrides the preset colors.
- **Application:** the selected colors are applied to the storefront via `:root` CSS variables (`--primary`, `--accent`) so the entire storefront re-skins instantly. The dashboard is unaffected.
- **Schema:** `Store.themePreset`, `Store.primaryColor`, `Store.accentColor` (all nullable, additive migration). Existing stores keep the default theme.
- **Source of truth:** `lib/theme.ts` centralizes the presets and color normalization; the dashboard customizer and storefront layout both import from it.

## Catalog Federation

The admin can link external stores (Shopify, Amazon, Takealot, AliExpress, WooCommerce, CSV) at `/dashboard/federation`, import their products, apply a markup, and resell them with auto-sync.

- **Link:** create a federation source (name, source type, target category, markup rule — percentage or fixed, sync interval). The link stores its config in a JSON column.
- **Sync:** running a sync pages through the upstream products, applies the markup rule to each price, and upserts them as `Product` rows tied to the link (matched by `externalId`). Re-syncs update existing products so upstream price changes flow through; orphaned products left by a removed source are re-linked instead of duplicated. Each run is recorded as a `FederationSyncRun` (RUNNING → SUCCESS/FAILED with created/updated counts).
- **Removal:** deleting a link hard-deletes its products that have never been ordered (images/inventory cascade), and archives + unlinks products on historical orders (preserving order history, mirroring the soft-delete policy). Everything runs in a single transaction.
- **Mock sources:** the MVP uses deterministic mock catalogs (`lib/federation/mock-sources.ts`) for each source type so the demo runs with no external credentials or network. The `UpstreamProduct` shape mirrors a real source client, so swapping the mock for real per-source connectors later requires no changes to the sync runner.
- **Security:** every page/action authorizes via `requireAdmin()`; the target category is verified to belong to the default store before a link is created.

## AI Features

ShopNova includes AI-powered merchandising and operations features. All AI routes are admin-gated and use a provider-agnostic OpenAI-compatible Chat Completions client (no new dependency — native `fetch`). When no API key is configured, deterministic mock generators run so the demo always succeeds instantly offline.

- **AI Product Generation (`POST /api/ai/generate-product`):** accepts product keywords and/or an image, returns structured JSON (title, description, tags, suggested price, category) that the admin product form autofills. The admin product form has an "AI Autofill" button. Vision image input is supported when a base64 image is supplied.
- **AI Insights / Ask ShopNova (`POST /api/ai/insights`):** answers merchant questions such as "Which collections drove growth this month?" by aggregating order-item revenue by category and comparing the current month against the previous one. Returns a natural-language summary plus supporting mini metric bars. A top-bar "Ask ShopNova" button in the dashboard opens a slide-over panel with suggested questions and a free-text input.
- **AI Order Triage & Fulfilment:** the admin order detail page shows an "AI Operations Copilot" card that triages the order (fraud risk, stock verification, auto-calculated weight & dimensions, cheapest-courier recommendation via the existing shipping registry). An "AI Fulfill & Book Courier" button advances the order to PROCESSING and generates a tracking number + shipping label. When no live courier is configured, a deterministic simulated recommendation is returned (clearly labelled).
- **Abandoned Cart Recovery:** the dashboard home page shows an "Active Carts & Recovery" feed derived deterministically from the store's real customers and products. A "Trigger Recovery Email" button builds the exact recovery email (personalized subject, abandoned items, 10% discount link) and shows a live preview. In production this would hand off to Resend/Customer.io; for the MVP it returns the rendered preview.

### AI environment variables

- `OPENAI_API_KEY` (preferred) or `AI_API_KEY` (generic alias) — the API key. When neither is set, deterministic mock generators run.
- `AI_BASE_URL` — override the OpenAI-compatible endpoint (e.g. Google Gemini, Groq, OpenRouter).
- `AI_MODEL` — override the model name.

See `.env.example` for provider-specific examples (OpenAI, Google Gemini, Groq, OpenRouter).

## Error Monitoring (Sentry)

ShopNova reports errors, traces, logs, and Session Replay to Sentry (`@sentry/nextjs`, project `shopnova` in organization `jordan-hirson`).

- **Initialization:** `instrumentation-client.ts` (browser: errors, tracing, Session Replay), `sentry.server.config.ts` (Node server), and `sentry.edge.config.ts` (edge runtime), all registered through `instrumentation.ts`, which also exports `onRequestError = Sentry.captureRequestError` so errors in Server Components, Route Handlers, Server Actions, and middleware are captured. `app/global-error.tsx` captures React render errors. `next.config.ts` is wrapped with `withSentryConfig` (org/project set, source-map upload via `SENTRY_AUTH_TOKEN`).
- **Sample rates:** tracing samples 100% in development and 10% in production. Session Replay samples 100% of sessions in development and 10% in production, plus 100% of sessions that hit an error.
- **Environment and release:** `environment` comes from `NEXT_PUBLIC_VERCEL_ENV` (falling back to `NODE_ENV`) and `release` from `NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA` on Vercel.
- **Configuration:** set `NEXT_PUBLIC_SENTRY_DSN` in `.env.local` (local) and in Vercel (Production and Preview). Set `SENTRY_AUTH_TOKEN` in Vercel (Production and Preview) so production source maps upload and stack traces stay readable. ShopNova uses a Sentry org auth token with the `org:ci` scope (named `vercel-source-maps`).
- **Hidden test route:** `GET /api/sentry-test-error` throws `Error: Sentry hidden route test error` on purpose. It is not linked from the UI, returns HTTP 500, and stays available for checking monitoring. Remove `app/api/sentry-test-error/route.ts` when it is no longer needed.
- **Verified in development:** a temporary route that threw `Error: Sentry test error 2026-12-17` reached Sentry as issue `SHOPNOVA-2` from the running dev server. The temporary route was removed afterwards.
- **Verified in production:** merge commit `ae48fbe1a826d4c29e92add252e047451f977311` deployed to Vercel production. `GET https://shopnova-rust.vercel.app/api/sentry-test-error` returned HTTP 500 and reached Sentry as issue `SHOPNOVA-3` (`https://jordan-hirson.sentry.io/issues/168852140/`). The in-app frame resolved to `app/api/sentry-test-error/route.ts`, function `GET`, line 7, with the source lines shown, so the uploaded source maps work. The issue was left unresolved for inspection.
- **No tests added:** Sentry setup and the test route are configuration/test-only; the unit test suite is unchanged (399 tests).

## Database Setup

```bash
npx prisma migrate deploy   # Apply migrations (full schema on a new database)
npx prisma generate         # Generate the Prisma Client
npm run db:seed             # Seed demo data
```

## Deployment to Vercel

ShopNova is deployed on [Vercel](https://vercel.com). The storefront and admin are available at a public URL, and every pull request gets its own preview deployment.

### 1. Connect the GitHub repository

1. Log in to [Vercel](https://vercel.com).
2. Click **Add New Project → Import** and select `JordanHirson/shopnova`.
3. Framework preset: **Next.js**. Build command: `npm run build`. Install command: `npm install`.
4. Click **Deploy**.

### 2. Set environment variables

In the Vercel project dashboard, go to **Settings → Environment Variables** and add every variable from [`.env.example`](.env.example):

| Variable | Required? | Source |
|----------|-----------|--------|
| `DATABASE_URL` | Yes | Hosted PostgreSQL (Neon / Supabase) |
| `TEST_DATABASE_URL` | No | Separate test database (never production) |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Yes | Clerk development instance |
| `CLERK_SECRET_KEY` | Yes | Clerk development instance |
| `STRIPE_SECRET_KEY` | No (for Stripe payments) | Stripe Dashboard → Test mode |
| `STRIPE_WEBHOOK_SECRET` | No (for Stripe payments) | Stripe webhook endpoint (see below) |
| `PAYFAST_MERCHANT_ID` | No (for PayFast) | PayFast Sandbox |
| `PAYFAST_MERCHANT_KEY` | No (for PayFast) | PayFast Sandbox |
| `PAYFAST_PASSPHRASE` | No (for PayFast) | PayFast Sandbox |
| `PAYFAST_TEST_MODE` | No | Set to `"true"` |
| `UPSTASH_REDIS_REST_URL` | Yes (production cart) | Upstash Redis |
| `UPSTASH_REDIS_REST_TOKEN` | Yes (production cart) | Upstash Redis |
| `NEXT_PUBLIC_SENTRY_DSN` | No (recommended, for error monitoring) | Sentry project `shopnova` → Settings → Client Keys (DSN) |
| `SENTRY_AUTH_TOKEN` | No (recommended, for readable production stack traces) | Sentry org auth token (`org:ci`; Settings → Organization → Auth Tokens, or `sentry token create`) |
| All others | Optional | See `.env.example` |

> **Clerk instance:** ShopNova uses the existing Clerk **development** instance (test keys `sk_test_...` / `pk_test_...`), not a separate production Clerk instance. Authentication runs against Clerk dev for both the storefront and admin.

### 3. Database setup

After the first deploy, run against the production `DATABASE_URL`:

```bash
npx prisma migrate deploy
npx prisma generate
npm run db:seed
npm run db:seed-orders   # optional demo customers + orders
```

Then grant admin access to your Clerk user:

```bash
npm run set-admin -- <clerkUserId>
```

### 4. Register live webhook URLs

Public URL: **https://shopnova-rust.vercel.app**

**Stripe (test mode):**
- Stripe Dashboard → Developers → Webhooks → Add endpoint
- URL: `https://shopnova-rust.vercel.app/api/webhooks/stripe`
- Events: `checkout.session.completed` (`checkout.session.async_payment_succeeded`,
  `checkout.session.async_payment_failed` and `checkout.session.expired` are handled too)
- Copy the `whsec_...` signing secret into Vercel as `STRIPE_WEBHOOK_SECRET` for **Production and
  Preview**, and set `STRIPE_SECRET_KEY` (test mode, `sk_test_...`) as well — the Stripe provider is
  only registered when both are present.

**PayFast Sandbox:**
- No dashboard registration is needed. ShopNova sends `notify_url` with every payment (built from the
  request origin in `features/payment/actions.ts`), so a payment started on the live site delivers its
  ITN to `https://shopnova-rust.vercel.app/api/webhooks/payfast`.
- Only the merchant credentials belong in Vercel: `PAYFAST_MERCHANT_ID`, `PAYFAST_MERCHANT_KEY`,
  `PAYFAST_PASSPHRASE` and `PAYFAST_TEST_MODE="true"`.

**Verified status of the live deployment:** a POST to
`https://shopnova-rust.vercel.app/api/webhooks/payfast` reaches signature verification
(`Missing PayFast signature.`, HTTP 400), so the PayFast credentials are live. The Stripe test-mode
endpoint is registered at `https://shopnova-rust.vercel.app/api/webhooks/stripe` for
`checkout.session.completed`, `checkout.session.async_payment_succeeded`,
`checkout.session.async_payment_failed` and `checkout.session.expired`, and both
`STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` are set in Vercel (Production and Preview). A POST
signed with the deployed `STRIPE_WEBHOOK_SECRET` returns `200 {"ok":true,"result":"ignored"}` for an
unhandled event type, while an unsigned POST returns `Invalid Stripe signature.` (HTTP 400), so the
live endpoint verifies signatures and Stripe is registered as a provider.

### 5. Preview deployments

Vercel creates a preview deployment for every pull request automatically — the project's Git integration is connected to `JordanHirson/shopnova`, so no extra configuration is needed.

Verified on the live project: pushing a branch to `JordanHirson/shopnova` produced its own preview deployment (`shopnova-git-<branch>-…vercel.app`) from that commit, which reached `READY` with the preview-scoped variables below and answered an unauthenticated request with Vercel Authentication's `302` to the sign-in page (API routes return `401`). Vercel only builds a commit it has not deployed before: a push whose SHA was already live in production produced no new build, so an existing branch needs a new commit before it gets its own preview.

Preview builds run the same `npm run build`, which loads `prisma.config.ts` and therefore needs `DATABASE_URL` at build time. A variable scoped to **Production only** makes every preview build fail with `DATABASE_URL is not set`, so the variables a preview needs are scoped to **Production and Preview**:

| Variable | Why previews need it |
|----------|----------------------|
| `DATABASE_URL` | Prisma config, plus storefront/admin data at build and runtime |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | Clerk middleware and sign-in |
| `NEXT_PUBLIC_CLERK_SIGN_IN_URL`, `NEXT_PUBLIC_CLERK_SIGN_UP_URL` | Sign-in / sign-up routes |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Cart store (production refuses an in-memory fallback) |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Stripe provider registration and webhook signature verification |

Preview deployments share this MVP's single production database and Redis, and they are protected by Vercel Authentication, so a preview URL is only openable by the Vercel team — pull-request previews are not public storefronts. Because of that protection, a gateway webhook cannot reach a preview URL (`401`), so webhook-driven payment flows are exercised against the production URL, not a preview.

### Public URL

**Storefront:** https://shopnova-rust.vercel.app
**Admin:** https://shopnova-rust.vercel.app/dashboard

> Existing local database from before the migration baseline? Run
> `npx prisma migrate resolve --applied 20260901000000_init` once to mark it
> as migrated, then use `npx prisma migrate dev` for any further schema changes.

## Seeding Demo Data

The seed script (`prisma/seed.ts`) creates reproducible development/demo data:

- **1 store** — ShopNova
- **5 categories** — Electronics, Home & Living, Fashion, Beauty, Sports & Outdoors
- **16 products** — distributed across categories, each with a name, slug, description, price, optional compare-at price, SKU, category, and store
- **Product images** — stable public image URLs (Unsplash)
- **Inventory** — each product gets a quantity and low-stock threshold

### How to run

```bash
npm run db:seed
```

Or via Prisma:

```bash
npx prisma db seed
```

### Is it safe to run again?

Yes. The seed is **idempotent** — it uses `upsert` operations keyed on unique slugs/SKUs, so running it multiple times will not create duplicate stores, categories, products, or inventory records. It never deletes or modifies existing application data.

> **Note:** This seed is intended for **development/demo purposes only**. It is not a production data migration.

## Seeding Demo Orders

The main seed creates the store, categories, products, and inventory — but NO customers or orders. The demo-orders seed (`prisma/seed-orders.ts`) fills that gap so the dashboard's "Recent orders" table, the AI insights growth %, and the Active Carts & Recovery feed all have realistic data.

- **6 customers** — also used by the abandonment feed.
- **~40 orders** — spread across THIS month and LAST month, weighted so Electronics leads growth (~+42–50%), followed by Fashion — exactly the story the AI insights demo tells.

### How to run

```bash
npm run db:seed-orders
```

Requires `npm run db:seed` to have been run first (it needs the store, categories, and products).

### Is it safe to run again?

Yes. It is **idempotent** — it upserts customers by `[storeId, email]` and skips orders whose `orderNumber` already exists. It never deletes existing orders/customers. Re-running after a month boundary simply adds more orders to the new "this month".

## Commands

| Command | Description |
|---------|-------------|
| `npm install` | Install dependencies |
| `npm run dev` | Start the dev server (http://localhost:3000) |
| `npm run build` | Production build |
| `npm run start` | Start the production server (after `build`) |
| `npm run lint` | Run ESLint |
| `npm test` | Run the unit test suite (Node native test runner) |
| `npm run db:seed` | Seed demo store, categories, products, and inventory |
| `npm run db:seed-orders` | Seed demo customers and orders (run after `db:seed`) |
| `npm run set-admin -- <clerkUserId>` | Grant the admin role on a Clerk user |
| `npm run set-admin -- <clerkUserId> --remove` | Revoke the admin role on a Clerk user |
| `npx prisma migrate resolve --applied <migration>` | Mark an existing database as already migrated (e.g. `20260901000000_init` after adopting the baseline) |
| `npx prisma db seed` | Run the Prisma seed (equivalent to `npm run db:seed`) |
| `npx prisma generate` | Generate the Prisma Client |
| `npx prisma validate` | Validate the Prisma schema |
| `npx prisma studio` | Open Prisma Studio (database browser) |
| `npx prisma migrate dev` | Create and apply a new migration (development) |
| `npx prisma migrate deploy` | Apply pending migrations (production) |
| `npx tsc --noEmit` | Type-check the project without emitting files |