# Auth Module

## Overview

The platform's **authentication and credential lifecycle**. It owns registration,
login, JWT issuance with rotating refresh tokens, OAuth (Google/GitHub) sign-in,
email verification, password reset/change, and logout — plus the guards
(`JwtAuthGuard`, `RolesGuard`), Passport strategies, and the `@CurrentUser`
decorator that the rest of the API relies on to identify the caller.

## Responsibilities

**Owns:**

- Credential verification (bcrypt, cost 12) and JWT access-token signing.
- **Refresh-token rotation with family-based reuse detection**: each refresh
  rotates the token within a `familyId`; presenting a revoked token revokes the
  whole family (sign-out-everywhere) — the standard defense against token theft.
- Email verification + password reset via single-use, hashed, expiring tokens
  (SHA-256 in the DB for lookup; bcrypt in Redis as the compared secret).
- OAuth account creation/linking.
- httpOnly refresh-cookie management (set/rotate/clear), scoped to
  `/api/v1/auth/refresh`.
- Authorization primitives (`JwtAuthGuard`, tier-based `RolesGuard`,
  `@CurrentUser`).

**Does not own:**

- Authorization *policy* per resource (that's `research-access` / `collaboration`).
- Email *delivery* (enqueues to `NotificationQueue`; the email-worker sends).
- Subscription/tier *management* beyond creating the default free tier on signup
  (that's `billing`).

## Architecture

```
AuthController (cookies, Swagger)            Strategies (Passport)
  └─ AuthService                               ├─ JwtStrategy   → validateUser
       register / login / refresh              ├─ GoogleStrategy → OAuthProfile
       handleOAuthCallback                     └─ GitHubStrategy → OAuthProfile
       forgot/reset/verify/resend/change      Guards
       logout / revokeAllRefreshTokens          ├─ JwtAuthGuard (passport 'jwt')
       │                                        └─ RolesGuard (tier hierarchy)
       ├─ Prisma (user, refreshToken, *Token, oAuthAccount, subscription)
       ├─ JwtService · bcrypt · crypto
       ├─ RedisService (rate limits + token bcrypt-hash store)
       └─ NotificationQueue (verification / reset emails)
```

**Token-side-effect invariant (register):** the verification token is generated
inside the user-creation transaction, but the Redis hash write and the email
enqueue happen **only after the transaction commits** (`persistAndSendEmailVerification`).
Redis and the queue are not transactional, so doing them inside the transaction
could send a verification email for a rolled-back user or orphan a Redis key.

## Interfaces

Base path `auth`. Tokens: access token in the JSON body; refresh token only ever
in the httpOnly cookie.

| Method & path | Auth | Body | Result |
| ------------- | ---- | ---- | ------ |
| `POST register` | — | `RegisterDto` | `201` `{ user, access_token }` + verification email |
| `POST login` | — | `LoginDto` | `200` `{ user, access_token }`, sets refresh cookie |
| `POST refresh` | refresh cookie | — | `200` `{ access_token }`, rotates cookie |
| `POST logout` | refresh cookie | — | `200` `{ message }`, clears cookie |
| `GET me` | JWT | — | current user profile |
| `GET oauth/{google,github}` + `/callback` | — | — | OAuth dance → cookie + `{ user, access_token }` |
| `POST forgot-password` | — | `ForgotPasswordDto` | `200` (never reveals existence) |
| `POST reset-password` | — | `ResetPasswordDto` | `200` / `400` |
| `POST verify-email` | — | `VerifyEmailDto` | `200` / `400` |
| `POST resend-verification` | — | `ResendVerificationDto` | `200` (never reveals existence) |
| `PUT password` | JWT | `ChangePasswordDto` | `200`, revokes all sessions |

**JWT payload:** `{ sub, email, tier, refresh_token_id? }`.
**`OAuthProfile`** (strategy → service): `{ provider, providerAccountId, email, firstName?, lastName?, picture? }`.

## Dependencies

| Dependency          | Source            | Use                                            |
| ------------------- | ----------------- | ---------------------------------------------- |
| `PrismaService`     | `common/prisma`   | Users, refresh tokens, verification/reset tokens, OAuth accounts, subscriptions. |
| `JwtService`        | `@nestjs/jwt`     | Sign access tokens.                            |
| `ConfigService`     | `@nestjs/config`  | `jwt` config (secret, expiries, cookie name).  |
| `RedisService`      | `common/redis`    | Rate limits + token bcrypt-hash store.         |
| `NotificationQueue` | `common/queues`   | Enqueue verification / reset emails.           |
| Passport strategies | this module       | Google/GitHub/JWT extraction.                  |

## Configuration

| Variable | Default | Purpose |
| -------- | ------- | ------- |
| `JWT_SECRET` | `default-secret-change-in-production` | Access-token signing key (**must override in prod**). |
| `JWT_EXPIRES_IN` | `7d` | Access-token lifetime. |
| `JWT_REFRESH_SECRET` | (default placeholder) | Reserved for refresh signing. |
| `JWT_REFRESH_EXPIRES_IN` | `30d` | Refresh-token + cookie lifetime. |
| `GOOGLE_CLIENT_ID` / `_SECRET` / `_CALLBACK_URL` | — | Google OAuth. |
| `GITHUB_CLIENT_ID` / `_SECRET` / `_CALLBACK_URL` | — | GitHub OAuth. |
| `NODE_ENV` | — | `production` ⇒ `secure` cookies. |

`BCRYPT_ROUNDS = 12` is a compile-time constant.

## Error Handling

- **Generic credential errors:** login failures (unknown email, bad password, no
  password hash) all return the same `Invalid email or password` — no user
  enumeration. `forgot-password` / `resend-verification` always return the same
  message whether or not the email exists.
- **Refresh-token reuse:** a revoked-token presentation revokes the entire family
  and returns `401`.
- **Concurrent registration:** the unique-email index (P2002) is caught and
  translated to the same friendly `409` as the pre-check.
- **OAuth:** missing email → `400`; GitHub noreply email → `400`; inactive local
  account is rejected with `401` **before** any OAuth linkage is written.
- **Rate limiting:** `forgot-password` (3/hour/email) and `resend-verification`
  (1/60s/email) return `429`.
- **Credential changes revoke sessions:** password reset and password change both
  revoke all active refresh tokens in the same transaction as the password write.

### Security assumptions (documented, not enforced in code)

OAuth sign-in **auto-links a provider identity to an existing local account by
matching email**. This relies on Google/GitHub returning verified emails (and the
explicit GitHub-noreply rejection). If a provider ever returned an
attacker-controlled email matching a victim's local account, this would be an
account-takeover vector. The behavior is intentionally retained (low likelihood
given the providers verify emails); hardening it to require a verified local
email would change a live onboarding flow and is tracked separately.

## Running Locally

```bash
docker-compose up -d            # postgres, redis, mailhog (from repo root)
npm run dev:backend

curl -s -X POST http://localhost:3000/api/v1/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"email":"a@b.com","password":"SuperSecurePassword123!","firstName":"A","lastName":"B"}'
# verification email is visible in MailHog (http://localhost:8025)

curl -i -X POST http://localhost:3000/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"a@b.com","password":"SuperSecurePassword123!"}'   # sets refresh cookie
```

## Test Coverage

```bash
npx jest --coverage \
  --collectCoverageFrom='modules/auth/**/*.ts' \
  --collectCoverageFrom='!modules/auth/**/*.spec.ts' \
  modules/auth
```

- **74 tests, all passing** across service (register happy/duplicate/P2002-race,
  login validation gates, refresh rotation + family-reuse revoke, OAuth
  linked/new/link-existing/inactive-ordering, reset/verify/resend edge cases,
  changePassword, getCurrentUser/validateUser, logout), controller (cookie set +
  **token stripped from body**, refresh missing cookie, OAuth callbacks,
  delegation), strategies (JWT secret-missing + validate, Google/GitHub profile
  mapping), the `@CurrentUser` decorator, guards, and module loading.
- **Coverage: 94.7% lines / 96.5% functions overall**; `auth.service.ts` 92.7%
  lines, controller 98.7%, strategies/decorator/DTOs 100%.
- **Not covered (and why):** the residual is non-critical — a few `|| 'free'`
  tier-fallback branches and login/refresh internal lines already exercised
  end-to-end, the `auth.module.ts` Passport `useFactory` wiring (declarative; only
  the metadata is asserted), and Swagger/decorator metadata. No happy path or
  error path of an auth operation is uncovered.

## Notable changes from the prior implementation

- **Fixed a correctness/reliability bug in `register`:** the verification email
  was enqueued via fire-and-forget `setImmediate` *inside* the DB transaction and
  the Redis hash was written inside it too. Both are now deferred to after commit
  and awaited (`persistAndSendEmailVerification`), so no email/Redis side effect
  can occur for a rolled-back user and queue failures surface.
- **Concurrent-registration race:** added P2002 translation to `409`.
- **OAuth ordering:** inactive local accounts are now rejected **before** linking.
- **Removed all `any`** (controller `req.user`/cookie helper, OAuth strategy
  signatures) via `OAuthProfile`/`AuthTokens` types; **cleared 835 lint errors**.
- **Deduplicated** the three copy-pasted cookie blocks into one generic
  `setRefreshTokenCookie`, and stripped WHAT-comments.
- Test count went from 21 → 74; service coverage 60% → 93%.
