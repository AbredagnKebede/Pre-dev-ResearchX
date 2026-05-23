# AI · Entitlements

## Overview

Tier-based access control for AI agents. Today its sole gated capability is the
**OSINT agent** (and its `osint` coverage tag), which requires **Premium+**.
Pure, side-effect-free functions consumed by the project-manager (routing),
agents (assertion), and dead-letter replay (re-entitlement check).

## Responsibilities

**Owns:** deciding whether a tier may use a given agent / coverage tag, routing
an unauthorized agent to its fallback, and the `AgentEntitlementError` contract.
**Does not own:** tier *resolution from the DB* (callers pass the tier), the
tier hierarchy itself (`billing/constants/tier-limits`), or billing policy.

## Architecture

Single file, pure functions: `canAccessAgent` / `canAccessCoverageTag`
(fail-closed via `TIER_HIERARCHY` lookups), `routeAgentForTier` (unauthorized
OSINT → `market_intelligence_ai`), `filterCoverageTagsByTier`,
`assertAgentAccess` (throws `AgentEntitlementError`), `resolveTierFromSubscriptions`.

## Interfaces

- `canAccessAgent(agentId, tier): boolean`
- `canAccessCoverageTag(tag, tier): boolean`
- `filterCoverageTagsByTier<T>(tags, tier): T[]`
- `routeAgentForTier(agentId, tier): { agentId, changed, originalAgentId }`
- `assertAgentAccess(agentId, tier): void` — throws `AgentEntitlementError` (code `AGENT_ENTITLEMENT_REQUIRED`, `retryable=false`).
- `resolveTierFromSubscriptions(subscriptions): string` (defaults `free`).

## Dependencies

`billing/constants/tier-limits` (`TIER_HIERARCHY`); `CoverageTag` type from
`validation/schemas`. No I/O, no state.

## Configuration

None. Gated agent (`osint_ai`), required tier (`premium`), and fallback
(`market_intelligence_ai`) are compile-time constants.

## Error Handling

**Fails closed:** an unknown/null tier resolves to level `0` and an unknown
*required* tier to `MAX_SAFE_INTEGER`, so no unrecognized value can accidentally
grant a gated agent. `assertAgentAccess` throws the typed, non-retryable
`AgentEntitlementError`; callers map it to `403`.

## Running Locally

Pure library — exercised via its unit tests or transitively by the AI pipeline.

## Test Coverage

```bash
npx jest --coverage --collectCoverageFrom='modules/ai/entitlements/**/*.ts' \
  --collectCoverageFrom='!modules/ai/entitlements/**/*.spec.ts' modules/ai/entitlements
```

- **11 tests; 100% statements / functions / lines, 87.5% branches.** Covers
  non-OSINT allow-all, OSINT premium/enterprise allow, sub-premium + **unknown +
  null tier deny (fail-closed)**, tag filtering, routing (authorized + fallback),
  and the typed error. Residual branches are decorative defaults on already-tested
  paths.

## Changes from prior implementation

Lint cleared; added fail-closed branch tests (unknown/null tier, null tag
inputs). No behavior change — logic was already correct and fail-closed.
