# Health Module

## Overview

Exposes the process's liveness and readiness probes. Orchestrators (Kubernetes,
load balancers, uptime monitors) call these endpoints to decide whether the
process should keep running and whether it should receive traffic. The module
exists so that infrastructure can make routing and restart decisions without any
knowledge of the application's internals.

## Responsibilities

**Owns:**

- The `GET /health` (liveness) and `GET /health/ready` (readiness) HTTP contract.
- Probing each *critical* runtime dependency (PostgreSQL, Redis) and aggregating
  the results into a single readiness verdict.
- Mapping that verdict onto an HTTP status code (`200` ready / `503` not ready).
- Bounding each probe with a timeout so a hung dependency fast-fails.

**Does not own:**

- The dependencies themselves — it only observes reachability, never manages
  connections, pools, or reconnection (that belongs to `PrismaService` /
  `RedisService`).
- Deep/business-level health (queue depth, model quotas, disk). Those belong to
  the `monitoring` module, not to an orchestrator probe.
- Authentication. Probes are intentionally unauthenticated (see Security note in
  Error Handling) so orchestrators can reach them.

## Architecture

```
HealthController ──> HealthService ──┬─> PrismaService.$queryRaw  (Postgres)
       │                             └─> RedisService.getClient().ping()  (Redis)
       └─ maps ReadinessResponseDto.status -> 200 | 503
```

- `health.controller.ts` — transport layer. Declares routes/Swagger and encodes
  the readiness verdict as an HTTP status code. No probing logic.
- `health.service.ts` — orchestration. Runs all dependency probes in parallel,
  each wrapped in a timeout, and never throws (a failed probe becomes
  `disconnected`). Owns the ready/not-ready decision.
- `health.constants.ts` — the shared, typed status vocabulary
  (`LIVENESS_STATUS`, `READINESS_STATUS`, `DEPENDENCY_STATUS`) and the probe
  timeout. Removes the stringly-typed coupling between controller and service.
- `dto/liveness-response.dto.ts`, `dto/readiness-response.dto.ts` — typed
  response contracts surfaced in Swagger.

## Interfaces

All paths are under the global prefix `API_PREFIX` (default `/api/v1`).

### `GET /health` — Liveness

- **Input:** none.
- **Output:** `200 OK`, `LivenessResponseDto`:
  ```json
  { "status": "ok", "timestamp": "2026-06-10T12:00:00.000Z" }
  ```
- **Contract:** returns `ok` whenever the process can serve a request. Touches no
  dependency, so it never fails for a dependency outage — that is what readiness
  is for. A non-200 here means the process should be restarted.

### `GET /health/ready` — Readiness

- **Input:** none.
- **Output:** `ReadinessResponseDto` with HTTP status encoding the verdict:
  - `200 OK` when every critical dependency is reachable:
    ```json
    {
      "status": "ready",
      "database": "connected",
      "redis": "connected",
      "timestamp": "2026-06-10T12:00:00.000Z"
    }
    ```
  - `503 Service Unavailable` when at least one is unreachable (same body shape,
    `status: "not ready"`, the failing dependency marked `disconnected`). The
    body is still returned with the 503 for diagnostics.
- **Contract:** `database` and `redis` are each `"connected"` or
  `"disconnected"`. `status` is `"ready"` only if **all** are connected.

> **Deviation from previous contract (intentional):** readiness now also probes
> Redis and adds a `redis` field; previously it checked only PostgreSQL. Redis is
> a critical dependency (BullMQ producer, rate limiting, response cache), so a
> probe that ignored it could report `ready` while the service could not serve
> Redis-backed traffic. The `database`, `status`, `timestamp` fields and the
> 200/503 codes are unchanged; the `redis` field is purely additive.

## Dependencies

| Dependency       | Source                                   | How it is used                                            |
| ---------------- | ---------------------------------------- | --------------------------------------------------------- |
| `PrismaService`  | `common/prisma` (imported `PrismaModule`)| `SELECT 1` round-trip to verify PostgreSQL reachability.  |
| `RedisService`   | `common/redis` (app-wide `@Global`)      | `PING` via the raw client to verify Redis reachability.   |

No external HTTP services, queues, or filesystem access.

## Configuration

The module itself reads **no** environment variables directly. It depends on
configuration consumed by its dependencies and the app bootstrap:

| Variable        | Type   | Default     | Required | Consumed by                          |
| --------------- | ------ | ----------- | -------- | ------------------------------------ |
| `DATABASE_URL`  | string | —           | Yes      | `PrismaService` (Postgres connection)|
| `REDIS_URL`     | string | —           | No\*     | `RedisService`                       |
| `REDIS_HOST`    | string | `localhost` | No\*     | `RedisService` (when `REDIS_URL` unset) |
| `REDIS_PORT`    | number | `6379`      | No\*     | `RedisService` (when `REDIS_URL` unset) |
| `API_PREFIX`    | string | `/api/v1`   | No       | Global route prefix (`main.ts`)      |

\* Provide either `REDIS_URL` or the host/port pair.

Probe timeout is a compile-time constant (`READINESS_PROBE_TIMEOUT_MS = 2000`)
in `health.constants.ts`, deliberately kept below typical orchestrator
`timeoutSeconds`.

## Error Handling

- **Probe failures are never thrown.** `HealthService.probe` catches any error or
  timeout, logs it via Nest's `Logger` (message + stack), and reports the
  dependency as `disconnected`. There are no silent failures — every failure is
  logged — and one failing dependency cannot break the check for the others.
- **Hung dependencies fast-fail.** Each probe is wrapped in
  `withTimeout(...2000ms)`; a dependency that hangs is treated as disconnected
  rather than blocking the request handler indefinitely.
- **Readiness surfaces as HTTP status.** The controller raises
  `HttpException(body, 503)` when the verdict is `not ready`, so orchestrators can
  route on the status code alone while still receiving the diagnostic body.
- **Security note (intentional):** both endpoints are unauthenticated by design —
  orchestrators must reach them pre-auth. They expose only coarse up/down state
  and timestamps; no secrets, identifiers, or internal error detail leak in the
  response body (error detail goes to logs only).

## Running Locally

From `backend/`:

```bash
# Start dependencies (postgres, redis) from repo root
docker-compose up -d

# Run the API
npm run dev:backend            # or, from repo root: npm run dev:backend

# Probe it (default prefix /api/v1)
curl -i http://localhost:3000/api/v1/health
curl -i http://localhost:3000/api/v1/health/ready

# Observe a 503: stop redis or postgres, then re-curl /ready
docker-compose stop redis && curl -i http://localhost:3000/api/v1/health/ready
```

## Test Coverage

Run (scoped to this component):

```bash
npx jest --coverage \
  --collectCoverageFrom='modules/health/**/*.ts' \
  --collectCoverageFrom='!modules/health/**/*.spec.ts' \
  modules/health
```

- **12 tests, all passing.** Files: `health.service.spec.ts` (probe success,
  per-dependency failure, all-fail, non-`Error` rejection logging, timeout),
  `health.controller.spec.ts` (liveness passthrough, ready body, 503 mapping +
  body), `health.module.spec.ts` (DI wiring).
- **Coverage: 100% statements / 100% functions / 100% lines.**
- **Not covered (and why):** the residual branch percentage comes entirely from
  `@nestjs/swagger` `@ApiProperty`/`@ApiResponse` decorator-metadata option
  objects (e.g. `enum: Object.values(...)`), which are declarative configuration,
  not runtime logic. Every executable logic branch — ready/not-ready,
  `Error`-vs-non-`Error` logging, and timeout-vs-resolve — is covered.
