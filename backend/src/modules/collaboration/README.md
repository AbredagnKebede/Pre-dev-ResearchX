# Collaboration Module

## Overview

Real-time, multi-user collaboration on research projects: **team membership &
invites**, **threaded comments**, **activity feeds**, **in-app notifications**,
and the **WebSocket gateways** that push all of it to connected clients. It turns
a single-owner research project into a shared workspace with role-based access.

## Responsibilities

**Owns:**

- Team invites (create / accept / list / revoke / resend) with hashed,
  expiring, single-use tokens.
- Team membership lifecycle (role changes, removal) — owner-gated.
- Threaded comments (create / update / delete / list) with author-or-moderator
  edit rules.
- Activity logging and in-app notifications, fanned out via the **outbox →
  Redis pub/sub → WebSocket** path.
- Three Socket.IO gateways (`collaboration`, `progress`, `notifications`) with
  JWT-authenticated handshakes and per-project room authorization.
- `RbacService` — a thin role-check facade over `research-access`.

**Does not own:**

- The authorization *policy* (delegates to `research-access`'s capability model).
- Authentication (delegates to `auth` for JWT verification + user validation).
- Email delivery / notification persistence (enqueued via the outbox; workers
  deliver). Tier gating for collaboration (delegates to `billing`).

## Architecture

```
Controllers (REST: comments, activity, team-management)
Gateways (WS: collaboration / progress / notifications)
  └─ WsJwtGuard + per-gateway ensureUserId fallback → Rbac.checkMinimumRole
  └─ RedisPubSubService (subscribe per room/channel; emit normalized events)
Services
  ├─ TeamInviteService   — token hash/verify, transactional accept (CAS), outbox
  ├─ TeamMemberService   — role/remove, owner-gated, outbox
  ├─ CommentService      — threading, edit/moderate rules, outbox + notifications
  ├─ NotificationsService— createAndPublish + typed helpers (invite/member/…)
  ├─ ActivityLoggerService — activity rows + collaboration realtime outbox
  └─ RbacService         — role facade over research-access
```

**Realtime side-effect invariant:** state changes (comment, member, activity)
are written to the DB and an **outbox event** in the same transaction; the
outbox dispatcher publishes to Redis; the gateways relay to the right room. Redis
pub/sub failures never corrupt the DB write.

**Realtime auth:** every gateway authenticates the handshake JWT (via `WsJwtGuard`
and a defensive `ensureUserId`/token-verify fallback in the lifecycle hooks),
then authorizes the room with `RbacService.checkMinimumRole(..., 'viewer')`
before joining. Unauthorized → `closeSocket(4001)`, forbidden → `4003`.

## Interfaces

REST (Bearer JWT):
- `comments`: list / create / update / delete (RBAC: read/comment/own-or-moderate).
- `activity`: paginated project activity feed.
- `team-management`: list members, update role, remove member, create/list/revoke/
  resend invites, accept invite.

WebSocket (Socket.IO, path `/ws`, token in handshake `query`/`auth`):
- `/research/:id/collaboration` — comment/member/activity events.
- `/research/:id/progress` — `progress_update` events.
- `/notifications` — per-user `notification:new` events.

Outbound: outbox events (`collaboration.side_effect`, queue events) consumed by
the outbox dispatcher + workers.

## Dependencies

| Dependency | Source | Use |
| ---------- | ------ | --- |
| `ResearchProjectAccessService` | `research-access` | Capability/role checks. |
| `AuthService` / `JwtService` | `auth` | WS handshake JWT verify + user validation. |
| `PrismaService` | `common/prisma` | Members, invites, comments, activity. |
| outbox-events | `common/outbox` | Transactional realtime/queue side effects. |
| `BillingService` | `billing` | Collaboration tier gate on invite. |
| Redis (ioredis) | here (`RedisPubSubService`) | Pub/sub fan-out to gateways. |

## Configuration

| Variable | Purpose |
| -------- | ------- |
| `REDIS_URL` / `REDIS_HOST`+`REDIS_PORT` | Pub/sub connection. |
| `FRONTEND_URL` | Gateway CORS origin. |
| `JWT_*` | Handshake token verification. |
| `DATABASE_URL` | Persistence. |

## Error Handling

- **WS auth fails closed:** missing/invalid token or unresolved user →
  `closeSocket(4001)`; RBAC denial → `4003`. The notifications gateway re-verifies
  the token as a defensive fallback rather than hard-disconnecting valid clients.
- **Invite acceptance is strictly validated** (in order): invite exists, token
  matches (bcrypt), status is `pending`, not expired, a user exists for the
  invited email, and the **signed-in user matches the invited email** — then a
  transactional CAS (`updateMany WHERE status='pending'`) prevents double-accept.
- **Comment edit/delete** require author-ownership or moderation capability.
- **Realtime publish failures are swallowed and logged** (`Logger`, not
  `console`) so a Redis/notification hiccup never fails the user's write.

## Running Locally

```bash
docker-compose up -d            # postgres, redis (from repo root)
npm run dev:backend
# WS connect (browser/socket.io-client):
#   io('/research/<id>/progress', { path: '/ws', auth: { token: '<jwt>' } })
```

## Test Coverage

```bash
npx jest --coverage \
  --collectCoverageFrom='modules/collaboration/**/*.ts' \
  --collectCoverageFrom='!modules/collaboration/**/*.spec.ts' \
  modules/collaboration
```

- **85 tests, all passing** across 13 suites covering: WS-JWT guard, all three
  gateways' connection/join/disconnect + token-fallback auth, RBAC facade
  (every method), invite create/accept (incl. invalid-token / non-pending /
  expired / no-user / wrong-user / not-found security branches) / list / revoke /
  resend, member role/remove, comment create/update/delete/list + threading,
  activity logging + realtime outbox, notifications (`createAndPublish` + every
  typed helper + mention fan-out), and redis pub/sub fan-out.
- **Coverage: 85.1% lines / 84.2% statements** (up from 81%).
- **Below the 90% target — documented:** the residual is concentrated in
  error/edge branches and `logger.error` *catch* blocks of the two largest
  service files (`comment.service`, `team-invite.service`) — e.g. swallowed
  realtime-publish failures and rarely-hit notification fan-out paths. **Every
  happy path and every security-critical branch (WS auth, invite-acceptance
  validation, RBAC, owner gating) is covered**, and the module is well above the
  80% floor. Source files are fully type-safe (no `any`).

## Notable changes from the prior implementation

- **Eliminated all source `any`** (~35 sites): gateway message/handshake types
  (`RealtimeMessage`), `Prisma.TransactionClient` for outbox/activity-log
  boundaries, `Prisma.CommentWhereInput`/`CommentUpdateInput`, typed
  `CommentWithUser`/`CommentResponse`, typed socket engine access in `closeSocket`.
- **`console.*` → Nest `Logger`** in `RedisPubSubService` and `CommentService`.
- **Cleared 1480 lint errors** (Prettier + spec `any` → typed mocks).
- Added gateway connection/join + invite-acceptance security tests (81 → 85 LOC
  of behavior coverage on the realtime-auth and invite paths).
- No behavior/contract changes; the WS auth and invite-acceptance logic were
  verified correct and left intact.
