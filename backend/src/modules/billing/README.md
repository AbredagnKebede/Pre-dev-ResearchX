# Billing Module

## Overview

Owns the **money path**: subscription lifecycle (subscribe / update / cancel /
invoices), provider abstraction (Stripe in production, a Fake provider for dev),
**webhook ingestion with exactly-once semantics**, and **usage metering + tier /
feature / limit enforcement** that the rest of the API consults before doing paid
work. It exists so subscription state, entitlements, and quotas have a single
authoritative owner.

## Responsibilities

**Owns:**

- Subscription CRUD via a `BillingProvider` abstraction.
- **Webhook processing** with idempotency (`stripeEvent` table) and signature
  verification (delegated to the provider).
- **Usage counters** (`usageCounter`) with a race-free atomic claim, and the
  `UsageLimitGuard` / `TierEnforcementGuard` that enforce limits/tiers/features.
- Tier resolution + caching (Redis), and revoking sessions when a tier changes.
- Periodic reconciliation of period-end cancellations (`BillingSchedulerService`).

**Does not own:**

- Authentication (delegates to `auth`).
- The actual feature behavior gated by a tier (each domain module).
- Email delivery (enqueues to `NotificationQueue`).

## Architecture

```
BillingController ──┬─ BillingService ── BillingProvider (Stripe | Fake)
                    │      └─ Prisma (subscription, billingCustomer, billingAuditEvent), Redis, Auth
                    └─ WebhookService ── provider.constructWebhookEvent (signature verify)
                           └─ stripeEvent idempotency → dispatch → handlers
RawBodyMiddleware  → preserves raw bytes on billing/webhooks/stripe (signature needs them)
Guards: UsageLimitGuard (@CheckChat/ResearchLimit), TierEnforcementGuard (@RequireTier/@RequireFeature)
UsageCounterService → atomic claim/refund
BillingSchedulerService → daily period-end downgrade sweep
```

**Why these designs are safe:**

- **Webhook exactly-once:** `WebhookService.claimEvent` inserts into `stripeEvent`
  (unique `stripeEventId`); a P2002 means a duplicate delivery → it loads the
  existing row and skips if already `processed`/`processing`. Errors are
  classified transient (DB/network → rethrow for retry) vs permanent (recorded,
  not retried).
- **Signature verification:** the Stripe provider calls
  `stripe.webhooks.constructEvent(rawBody, signature, secret)` — the correct
  primitive — on the **unparsed** body (preserved by `rawBody: true` + middleware).
- **Race-free metering:** `UsageCounterService.claimUsage` is a single
  `INSERT … ON CONFLICT DO UPDATE SET used = used+1 … WHERE used < limit
  RETURNING` — the limit is enforced atomically in one statement, eliminating the
  read-then-increment TOCTOU. `-1` = unlimited; refunds are guarded by `used > 0`.
- **Fail-closed config:** Stripe provider constructor throws if any of
  `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, price IDs, or `FRONTEND_URL` is
  missing; `BillingModule` refuses to boot Fake billing in production.

## Interfaces

Base path `billing`.

| Method & path | Auth | Result |
| ------------- | ---- | ------ |
| `POST subscribe` | JWT | `201` checkout session / subscription |
| `PUT update` | JWT | `200` updated subscription |
| `POST cancel` | JWT | `200` cancel-at-period-end scheduled |
| `GET subscription` | JWT | `200` current subscription |
| `GET invoices?limit` | JWT | `200` `{ data, total }` |
| `POST webhooks/stripe` | **signature** (no JWT) | `200` `{ received: true }`; `400` invalid signature |
| `POST webhooks/stripe/replay` | **JWT + AdminGuard** | `200` `{ replayed: true }` |
| `POST webhooks/simulate` | none (**dev/fake only**) | `200`; `403` in prod or stripe mode |

Enforcement decorators (applied by other modules): `@CheckResearchLimit`,
`@CheckChatLimit` (→ `UsageLimitGuard`); `@RequireTier(...)`,
`@RequireFeature(...)` (→ `TierEnforcementGuard`).

## Dependencies

| Dependency | Source | Use |
| ---------- | ------ | --- |
| `BillingProvider` | this module (Stripe/Fake) | Subscriptions + webhook signature verify. |
| `PrismaService` | `common/prisma` | Subscriptions, events, counters, audit. |
| `RedisService` | `common/redis` | Tier cache. |
| `AuthService` | `auth` | Revoke sessions on tier change. |
| `NotificationQueue` | `common/queues` | Payment-failed emails. |
| `AdminGuard` | `admin/guards` | Gate the operator-only webhook replay. |
| `JwtAuthGuard` | `auth` | Authentication. |

## Configuration

| Variable | Required when | Purpose |
| -------- | ------------- | ------- |
| `BILLING_PROVIDER` | always (`fake`/`stripe`) | Selects provider; `stripe` mandatory in prod. |
| `STRIPE_SECRET_KEY` | provider=stripe | Stripe API key. |
| `STRIPE_WEBHOOK_SECRET` | provider=stripe | Webhook signature secret. |
| `STRIPE_PRICE_{BASIC,PREMIUM,ENTERPRISE}` | provider=stripe | Tier → price mapping. |
| `FRONTEND_URL` | provider=stripe | Checkout redirect base. |
| `ADMIN_USER_IDS` | to use webhook replay | Operator allowlist (see `admin`). |
| `DATABASE_URL`, Redis, `JWT_*` | always | Infra. |

## Error Handling

- **Webhook failures** are recorded on the `stripeEvent` row; transient errors
  (ECONNREFUSED/ETIMEDOUT/ENOTFOUND/P1001/P1002) are rethrown so the delivery is
  retried, permanent errors are not.
- **Invalid signature** → `400` (no processing).
- **Usage limit exceeded** → structured `403` with `current_tier`, `resource`,
  and `upgrade_url`.
- **Tier/feature gate** fails **closed**: unknown user tier → level 0 (lowest);
  an unknown *required*-tier name (decorator typo) → `Infinity` (nobody passes),
  never an accidental open grant.
- Subscribe/update/cancel revoke all refresh sessions and write a
  `billingAuditEvent` so entitlement changes are auditable and take effect
  immediately.

## Running Locally

```bash
docker-compose up -d            # postgres, redis (from repo root)
# Dev uses the Fake provider; simulate webhooks without Stripe:
npm run dev:backend
curl -s -X POST http://localhost:3000/api/v1/billing/webhooks/simulate \
  -H 'Content-Type: application/json' \
  -d '{"type":"checkout.session.completed","data":{"subscription":"sub_1","customer":"cus_1","metadata":{"tier":"basic","userId":"<id>"}}}'
```

## Test Coverage

```bash
npx jest --coverage \
  --collectCoverageFrom='modules/billing/**/*.ts' \
  --collectCoverageFrom='!modules/billing/**/*.spec.ts' \
  modules/billing
```

- **103 tests, all passing** across 13 suites: webhook idempotency/dispatch/
  transient classification, Stripe + Fake providers (incl. signature
  construction), atomic usage claim/refund, both guards (incl. fail-closed
  unknown-tier paths), scheduler period-end downgrades, services, DTOs, module
  bootstrap, and the **replay-guard regression test** (must be `JwtAuthGuard,
  AdminGuard`).
- **Coverage: 99.5% statements / 99.5% lines / 100% functions.**
- **Not covered (and why):** residual *branch* gaps are Swagger `@ApiResponse`
  decorator metadata on the controller, DI constructors, and one unreachable
  feature-tier `?? 0` fallback (the `FEATURE_TIER_MAP` only maps known tiers).
  Every webhook, metering, and authorization decision branch is covered.

## Notable changes from the prior implementation

- **Security fix:** `POST webhooks/stripe/replay` was gated by `@Roles('enterprise')`.
  Since `RolesGuard` is **subscription-tier**-based, *any enterprise customer*
  could replay arbitrary webhook events (re-driving subscription state). It is now
  gated by `AdminGuard` (the `ADMIN_USER_IDS` operator allowlist), consistent with
  the `admin` module. **Interface deviation:** enterprise customers lose access to
  an endpoint they should never have had — intentional, documented.
- **Fail-closed hardening:** `TierEnforcementGuard` now treats an unknown
  *required*-tier name as an impossibly high bar (`Infinity`) instead of `0`, so a
  decorator typo can't silently grant a paid feature to everyone.
- **Cleared 205 lint errors** (Prettier + spec `any` → typed mocks). No source
  `any` existed. The provider/webhook/metering logic was already production-grade
  and is unchanged.
