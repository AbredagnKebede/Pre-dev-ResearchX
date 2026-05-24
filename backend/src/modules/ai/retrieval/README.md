# AI · Retrieval

## Overview

The **RAG retrieval layer** for expert agents: turns a research task into a web
search, normalizes the results into citable evidence, and enforces that agent
output is grounded in that evidence. It exists so verified expert tasks cannot
complete without real, traceable sources — retrieval failure is a hard, retryable
error, not a silent degrade.

## Responsibilities

**Owns:** query construction, the search/content-fetch adapters, source
normalization (stable IDs, canonical URLs, credibility scoring), the
prompt-side evidence block, the grounding validator, and the retrieval-audit
attachment.
**Does not own:** the agent prompt/LLM call, the evidence contract *schema*
(owned by `ai/validation`), or persistence.

## Architecture

- `retrieval-orchestration.service.ts` — entry point. Builds the query, refuses
  if the provider is unconfigured (`RETRIEVAL_PROVIDER_NOT_CONFIGURED`) or
  returns nothing (`RETRIEVAL_NO_SOURCES`), optionally fetches page bodies, and
  normalizes each result into `RetrievedEvidence`. A per-source fetch failure
  degrades to snippet-only rather than failing the task.
- `adapters/brave-search.adapter.ts` — Brave Web Search client (swappable HTTP
  client via `setHttpClient`); filters out resultless rows; clamps `limit` to
  1–10.
- `adapters/web-content-fetcher.adapter.ts` — best-effort page fetch + HTML→text
  extraction, with an **SSRF guard** that refuses non-HTTP(S) schemes and
  internal hosts (loopback, RFC1918, link-local/metadata, IPv6 ULA/link-local).
- `source-normalizer.service.ts` — canonical URL (sorted query, no fragment),
  deterministic content-hash IDs, publisher/source-type inference, credibility
  score. Resilient to malformed URLs.
- `evidence-grounding.ts` — `formatEvidenceForPrompt` (evidence block + required
  JSON shape), `validateEvidenceGrounding` (every claim/source must cite a real
  retrieved ID with a usable URL + `retrieved_at`), `attachRetrievalAudit`, and
  `formatEvidenceContractMarkdown`.
- `retrieval.errors.ts` / `retrieval.types.ts` — typed failures (extending
  `LLMOutputValidationError`) and the shared contracts.

## Interfaces

- `RetrievalOrchestrationService.retrieveForExpertTask(input)` →
  `RetrievalResult { sources, metadata }`; `isConfigured()`.
- `SourceNormalizerService.normalize(result, opts)` → `RetrievedEvidence`;
  `fingerprintQuery(q)`.
- `validateEvidenceGrounding(output, sources)` → `{ valid, errors[] }`.
- `formatEvidenceForPrompt(sources)`, `attachRetrievalAudit(output, result)`,
  `formatEvidenceContractMarkdown(output, { headingLevel? })`.

## Dependencies

`@nestjs/common`/`config`, `axios` (HTTP), Node `crypto` (hashing), Node `URL`,
and `EvidenceContractSchema` from `ai/validation`.

## Configuration

- `BRAVE_SEARCH_API_KEY` — gates `isConfigured()`; absent ⇒ retrieval refuses.
- `RETRIEVAL_MAX_SOURCES` (default 5), `RETRIEVAL_FETCH_PAGES` (`'true'` to fetch
  bodies), `RETRIEVAL_SEARCH_TIMEOUT_MS` (8000),
  `RETRIEVAL_FETCH_TIMEOUT_MS` (8000), `RETRIEVAL_FETCH_MAX_BYTES` (500000).
- `RETRIEVAL_POLICY_VERSION` (`retrieval-v1`) is stamped into every result.

## Error Handling

Unavailable evidence throws `RetrievalEvidenceUnavailableError` (retryable, with a
`failureCode`) so the worker retries rather than completing a task ungrounded.
Page-fetch errors are caught and logged, degrading that source to snippet-only.
Malformed source URLs no longer throw — the source is emitted with the raw URL
and default classification (and is simply not citable downstream). The content
fetcher refuses internal/non-HTTP targets before issuing any request.

**Known limitation (intentional):** the SSRF guard is a host-literal check and
does not resolve DNS, so a public hostname resolving to a private IP is not
blocked; it is a defense-in-depth layer, not a complete SSRF control.

## Running Locally

Set `BRAVE_SEARCH_API_KEY` and (optionally) `RETRIEVAL_FETCH_PAGES=true`, then
call `retrieveForExpertTask`. The unit tests inject fake adapters/HTTP clients, so
no API key or network is needed to run them.

## Test Coverage

```bash
npx jest --coverage --collectCoverageFrom='modules/ai/retrieval/**/*.ts' \
  --collectCoverageFrom='!modules/ai/retrieval/**/*.spec.ts' modules/ai/retrieval
```

- **39 tests; ~98% lines, ~86% branches across the subtree.** Covers the
  configured/no-source/fetch-pages/fetch-failure/malformed-URL orchestration
  paths, every source-type and credibility branch (incl. the reordered sec.gov
  classification), the SSRF guard rejections, every grounding-validator failure
  mode, the markdown formatter, and the typed errors.
- Remaining uncovered lines are a defensive post-loop `NORMALIZATION_EMPTY` guard
  (unreachable given the prior non-empty check) and a few adapter early-returns —
  above the 80% floor with no critical path uncovered.

## Changes from prior implementation

- **`inferSourceType`/`scoreCredibility` reordering:** specific host rules
  (sec.gov→regulatory, uspto/patents) now precede the generic `.gov`/`.edu`
  rules that previously shadowed them as dead branches.
- **Malformed-URL resilience:** `source-normalizer` parses URLs via a non-throwing
  helper, so one bad search result degrades instead of aborting the whole
  retrieval (the no-fetch path was previously unguarded).
- **SSRF guard** added to `web-content-fetcher` (scheme + internal-host refusal).
- Added `retrieval.errors.spec.ts`; expanded normalizer/fetcher/orchestration/
  grounding specs; replaced `as any` in adapter specs.
