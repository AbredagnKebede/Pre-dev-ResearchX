# Chat Module (RAG)

## Overview

Provides **retrieval-augmented Q&A** over a research project's generated report.
A user asks a natural-language question; the module embeds it, retrieves the most
relevant report chunks from Pinecone, asks an LLM to answer **strictly from those
chunks**, persists the exchange, and meters the user's quota. It also serves and
clears per-user chat history. It exists so users can interrogate a long report
conversationally without the model hallucinating beyond the report's evidence.

## Responsibilities

**Owns:**

- The `research/:id/chat` endpoints (send, history, clear).
- The RAG pipeline: embed question → Pinecone top-K → re-materialize chunks from
  Postgres in relevance order → grounded LLM call → persist → shape response with
  sources and citations.
- Citation extraction from the model's answer (`[Source N]` and legacy
  `[Section: …]` forms), with deterministic fallback to retrieved sources.
- Per-user chat-history pagination and deletion.

**Does not own:**

- **Authorization** beyond invoking it (delegates to `RbacService.checkMinimumRole`).
- **Quota policy / counting** (delegates claim/refund to `UsageCounterService`;
  the hard pre-flight limit to `UsageLimitGuard`).
- **Embedding/LLM provider selection** (delegates to `LLMAdapterService`).
- **Vector storage** (delegates to `PineconeService`) and **report generation**
  (the `research` pipeline produces the `ReportVersion` + `MrpChunk` rows it reads).

## Architecture

```
ChatController  (JwtAuthGuard class-level; UsageLimitGuard+@CheckChatLimit on send)
  └─ ChatService
       sendMessage:
         checkMinimumRole → loadProject → getUserTier → loadChatableReportVersion
         → [claim usage] → retrieveContext → buildMessages → llm.chat
         → persistExchange → [release reservation] → buildResponse
         (on any throw before persist: refundQuietly)
       getChatHistory / clearChatHistory: checkMinimumRole → Prisma
```

`sendMessage` is intentionally a thin orchestrator; each step is a focused private
method:

- `loadProject` / `loadChatableReportVersion` — existence + readiness gating
  (report `ready|degraded` **and** chunks embedded) before any quota is spent.
- `retrieveContext` — embedding + Pinecone query + Postgres re-materialization,
  preserving Pinecone's rank (unknown chunks fall to the end).
- `buildMessages` — system/user prompt assembly with prompt-injection fencing.
- `persistExchange` — atomic `createMany` of the user+assistant turns.
- `buildResponse` — sources + citations (model citations, else deterministic).
- `refundQuietly` — refund-on-failure that never masks the original error.

## Interfaces

All endpoints are under `research/:id/chat` and require a Bearer JWT.

### `POST research/:id/chat` — send a message

- **Guards:** `JwtAuthGuard`, `UsageLimitGuard` (`@CheckChatLimit`). `200 OK`.
- **Body:** `SendChatMessageDto` — `{ message: string }` (1–4000 chars, non-empty).
- **Response:** `ChatResponseDto`:
  ```ts
  {
    message: string;                 // grounded assistant reply
    citations: { section_name; chunk_index }[];
    sources: { section_name; chunk_index; report_version_id; score?; preview }[];
    reportVersionId: string;
  }
  ```
- **Errors:** `404` project not found; `400` report not ready / embeddings not
  ready / no relevant context / embedding failure; `403` insufficient role;
  `402/429` from the usage guard.

### `GET research/:id/chat/history` — paginated history (current user)

- **Query:** `ChatHistoryQueryDto` — `page` (≥1, default 1), `limit` (1–100,
  default 50); both coerced from string query params.
- **Response:** `PaginatedChatHistoryDto` — `{ data: ChatMessageDto[], pagination }`.

### `DELETE research/:id/chat/history` — clear history (current user)

- **Response:** `200 OK` `{ success: true }`. Deletes only the caller's messages.

### Outbound contracts

- `LLMAdapterService.embed({ input, model: 'gemini-embedding-001', tenant_id, tenant_tier })`
- `LLMAdapterService.chat({ messages, model: 'gemini-2.5-flash', temperature: 0.3, … })`
- `PineconeService.queryVectors(vector, { research_project_id, report_version_id }, 5)`

## Dependencies

| Dependency             | Source                | Role                                              |
| ---------------------- | --------------------- | ------------------------------------------------- |
| `RbacService`          | `collaboration`       | Minimum-role (`viewer`) authorization.            |
| `BillingService`       | `billing`             | Resolve the project owner's tier for provider routing. |
| `UsageCounterService`  | `billing`             | Claim/refund a chat-message unit of quota.        |
| `UsageLimitGuard`      | `billing`             | Pre-flight hard limit on send.                    |
| `LLMAdapterService`    | `ai/llm`              | Provider-agnostic embed + chat.                   |
| `PineconeService`      | `common/pinecone`     | Vector similarity search.                         |
| `PrismaService`        | `common/prisma`       | Read project/report/chunks, persist & read messages. |

Model IDs come from `ai/llm/constants/model-ids` (`GEMINI_EMBED`, `GEMINI_CHAT.FLASH`).

## Configuration

No environment variables are read directly by this module. Tunables are
compile-time constants in `chat.service.ts`: `RAG_TOP_K = 5`,
`RAG_TEMPERATURE = 0.3`, `RAG_EMBEDDING_MODEL`, `RAG_CHAT_MODEL`, and the
`SendChatMessageDto` 4000-char limit. Transitive config: `DATABASE_URL`,
Redis (billing/usage), `PINECONE_*`, and the LLM provider keys consumed by
`LLMAdapterService`.

## Error Handling

- **Pre-flight gates** (`404` project, `400` report/embeddings not ready) run
  **before** any quota is claimed — no refund needed, no provider cost.
- **Failures after claim, before persistence** (embedding/Pinecone/LLM/no-context)
  trigger `refundQuietly`, which returns the reserved unit and **never throws**:
  a refund error is logged for reconciliation and the **original** error is the
  one propagated to the caller (the refund cannot mask the root cause).
- **Quota is released** (`usageReserved = false`) only after the exchange is
  durably persisted — past that point a refund would be incorrect because the
  user received an answer.
- **Prompt-injection defense:** report text is fenced in the system prompt as
  untrusted evidence; the model is instructed to ignore embedded instructions.
- All cross-tenant access is prevented by `research_project_id` filters on both
  the Pinecone query and every Prisma read/write; history and clear are scoped to
  the requesting `userId`.

## Running Locally

```bash
docker-compose up -d            # postgres, redis (from repo root)
npm run dev:backend

# Requires a project with a generated, embedded report version.
curl -s -X POST http://localhost:3000/api/v1/research/<projectId>/chat \
  -H "Authorization: Bearer <token>" -H 'Content-Type: application/json' \
  -d '{"message":"What are the key findings?"}'

curl -s "http://localhost:3000/api/v1/research/<projectId>/chat/history?page=1&limit=20" \
  -H "Authorization: Bearer <token>"
```

## Test Coverage

```bash
npx jest --coverage \
  --collectCoverageFrom='modules/chat/**/*.ts' \
  --collectCoverageFrom='!modules/chat/**/*.spec.ts' \
  modules/chat
```

- **32 tests, all passing** across service (happy path + every retrieval/refund
  failure branch, both-unknown rank fallback, refund-masking, citation
  extraction), controller (delegation, `200`, guard wiring), DTO (query coercion,
  validation bounds), and module loading.
- **Coverage: 100% statements / 100% functions / 100% lines** for every file.
- **Not covered (and why):** residual *branch* gaps are non-logic only — the
  Nest DI constructor (annotated `/* istanbul ignore next */`) and Swagger/
  class-validator decorator-metadata option objects in the DTO. Every executable
  logic branch is covered.

## Notable changes from the prior implementation

- **Decomposed the ~180-line `sendMessage`** into single-responsibility helpers
  (`loadProject`, `loadChatableReportVersion`, `retrieveContext`, `buildMessages`,
  `persistExchange`, `buildResponse`, `refundQuietly`). No behavior change.
- **Fixed refund error-masking:** a failing refund is now logged and swallowed so
  the original failure is the one surfaced to the caller.
- **`RAG_CHAT_MODEL` now uses `GEMINI_CHAT.FLASH`** instead of a hardcoded string,
  matching the embedding model's constant usage.
- **Lint/format brought to gate** (was 83 Prettier errors) and the spec's
  `as any` replaced with typed mocks (`no-explicit-any` is an error rule).
- Added controller, DTO, and module test suites (previously untested).
