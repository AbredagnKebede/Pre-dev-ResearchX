# LLM Adapter Module (`modules/ai/llm`)

## Overview

Provider-agnostic LLM adapter that routes `chat()` and `embed()` calls through
a configurable failover chain. Wraps five providers (three active:
Google Gemini, Groq, OpenRouter; two latent: Anthropic, OpenAI) behind a
uniform interface. Negotiates structured-output format across providers with
differing capabilities, handles 413 model-upgrade and 404 model-fallback,
enforces per-provider/per-tenant rate limits and concurrency guards, leases API
keys through a Redis-backed multi-key rotation pool, gates access through an
in-process or Redis-backed circuit breaker, writes token usage to Prisma, and
emits observability metrics.

## Responsibilities

- **Chat & embed orchestration** — accept a `ChatParams` / `EmbedParams`,
  select a model, acquire rate/concurrency/budget capacity, check the response
  cache, delegate to the provider, cache the result, record usage, and emit
  metrics.
- **Provider failover** — walk the configured chain (`google` → `groq` →
  `openrouter` by default); skip providers that are denied by policy,
  circuit-broken, or disabled; fail over on transient errors per
  `shouldFailover()`.
- **Model selection** — pick the smallest model that fits the estimated token
  count; upgrade to a larger model within the same provider on 413; fall back
  to a peer model on 404.
- **Structured-output negotiation** — map the abstract `json_schema` /
  `json_object` requirement onto each provider's actual capabilities,
  degrading through `json_schema` → `json_object` → `prompt_fallback`.
- **Key pool** — multi-key rotation via Redis Lua scripts; leases the
  least-loaded key, retries transient failures on a different key, and
  cooldowns keys that return rate-limit or credit-exhausted errors.
- **Rate limiting & concurrency** — Redis-backed sliding-window RPM counters
  with 80 % safety margins; per-provider and per-tenant-tier concurrency
  semaphores with configurable caps.
- **Circuit breaker** — two implementations (in-process `ProviderCircuitBreaker`
  for single-process deployments; `RedisBackedCircuitBreaker` for workers)
  with closed → open → half_open states and a cross-process probe protocol.
  Fail-open on Redis errors.
- **Response cache** — in-memory composite-key cache with configurable TTL.
- **Token usage** — persists every call (provider, model, token counts, key
  lease id) to Prisma.
- **Observability** — metrics interface (`LLMAdapterMetrics`) with failover,
  fallback, skip, and per-key token counters.

## Architecture

```
┌─────────────────────────────────────────────────────────┐
│                   LLMAdapterService                     │
│  chat(params) / embed(params) / checkHealth()           │
│                                                         │
│  ┌─────────────┐  ┌──────────────┐  ┌───────────────┐  │
│  │ Model       │  │ Rate         │  │ Provider      │  │
│  │ Selector    │  │ Limiter      │  │ Chain         │  │
│  │             │  │ (Redis       │  │ (google,groq, │  │
│  │ (token      │  │  counters)   │  │  openrouter)  │  │
│  │  estimate)  │  │              │  │               │  │
│  └─────────────┘  └──────────────┘  └───────┬───────┘  │
│                                             │           │
│   ┌─────────────┐  ┌──────────────┐  ┌──────▼────────┐ │
│   │ Response    │  │ Circuit      │  │ Providers     │ │
│   │ Cache       │  │ Breaker      │  │ gemini/groq/  │ │
│   │ (in-memory) │  │ (Redis/      │  │ openrouter    │ │
│   │             │  │  in-process) │  │               │ │
│   └─────────────┘  └──────────────┘  └───────┬───────┘ │
│                                              │          │
│   ┌─────────────┐  ┌──────────────┐  ┌───────▼───────┐ │
│   │ Token Usage │  │ Budget       │  │ Key Pool      │ │
│   │ (Prisma)    │  │ Service      │  │ (Redis Lua)   │ │
│   │             │  │ (Step 10)    │  │               │ │
│   └─────────────┘  └──────────────┘  └───────────────┘ │
└─────────────────────────────────────────────────────────┘
```

The adapter is the single integration point: consumers call
`llmAdapterService.chat(params)` and receive a `ChatResponse` with the
final content, provider, model, structured-output mode, key lease id, and
token counts.

## Interfaces

### `LLMProvider` (`interfaces/llm-provider.interface.ts`)

```ts
interface LLMProvider {
  chat(params: ChatParams): Promise<ChatResponse>;
  embed(params: EmbedParams): Promise<EmbedResponse>;
  getProviderName(): LLMProviderName;
  getCapabilities(): LLMProviderCapabilities;
  checkHealth(): Promise<{ healthy: boolean; responseTimeMs?: number; error?: string }>;
}

interface LLMProviderCapabilities {
  jsonObject: boolean;
  jsonSchema: boolean;
  strictJsonSchema: boolean;
  toolCalls: boolean;
}
```

### `ICircuitBreaker` (`utils/circuit-breaker.interface.ts`)

```ts
interface ICircuitBreaker {
  isAvailable(provider: string): Promise<boolean>;
  recordSuccess(provider: string): Promise<void>;
  recordFailure(provider: string): Promise<void>;
  getState(provider: string): Promise<CircuitState>;
}
```

### `LLMAdapterMetrics` (`services/llm-observability.metrics.ts`)

```ts
interface LLMAdapterMetrics {
  increment(name: string, labels?: Record<string, string | number | boolean | undefined>, value?: number): void;
  setGauge?(name: string, value: number, labels?: Record<string, string | number | boolean | undefined>): void;
}
```

### Error classes (`errors/llm.errors.ts`)

13 concrete error classes extending `LLMBaseError` with `retryable` flag;
`toProviderError(error: unknown): ProviderErrorLike` narrows thrown values;
`shouldFailover(error): boolean` gates provider-chain retry.

### Key pool (`keypool/key-pool.service.ts`)

`LLMKeyPoolService.withKey<T>(provider, fn, opts)` — leases a key, invokes
`fn(lease)`, classifies outcome, retries transient errors on other keys.

## Dependencies

**NestJS**: `@nestjs/common`, `@nestjs/config` (ConfigModule).<br>
**Infrastructure**: Redis (ioredis), Prisma (`LLMTokenUsage` model).<br>
**SDKs**: `@google/generative-ai`, `openai`, `@anthropic-ai/sdk` (commented
out).<br>
**Module imports**: `PrismaModule`, `RedisModule`, `ConfigModule`.<br>
**Siblings**: `ProjectBudgetService` (optional, setter-injected for Step 10).

## Configuration

| Env var | Default | Purpose |
|---|---|---|
| `GEMINI_API_KEY` | — | Gemini API key (required) |
| `GROQ_API_KEY` | — | Groq API key (required) |
| `OPENROUTER_API_KEY` | — | OpenRouter API key (required) |
| `GEMINI_MODEL` | `gemini-2.5-flash` | Default Gemini chat model |
| `GROQ_MODEL` | `llama-3.1-8b-instant` | Default Groq chat model |
| `OPENROUTER_MODEL` | `meta-llama/llama-3.2-3b-instruct:free` | Default OpenRouter chat model |
| `LLM_PROVIDER_CHAIN` | `google,groq,openrouter` | Comma-separated provider failover order |
| `LLM_KEY_POOL_ENABLED` | `false` | Enable multi-key rotation (adds `_KEY_1…_4` slots) |
| `LLM_PROVIDER_CONCURRENCY_GOOGLE` | `4` | Max concurrent Gemini calls |
| `LLM_PROVIDER_CONCURRENCY_GROQ` | `2` | Max concurrent Groq calls |
| `LLM_PROVIDER_CONCURRENCY_OPENROUTER` | `2` | Max concurrent OpenRouter calls |
| `LLM_TENANT_CONCURRENCY_FREE` | `1` | Tenant concurrency cap (free tier) |
| `LLM_TENANT_CONCURRENCY_PREMIUM` | `4` | Tenant concurrency cap (premium tier) |
| `GEMINI_RPM_LIMIT` | tier-based | Override Gemini RPM cap |
| `GROQ_RPM_LIMIT` | agent default | Override Groq RPM cap |
| `OPENROUTER_RPM_LIMIT` | agent default | Override OpenRouter RPM cap |

Multi-key slots: `GEMINI_API_KEY_1…_4`, `GROQ_API_KEY_1…_4`,
`OPENROUTER_API_KEY_1…_4`.

## Error Handling

All provider errors are normalized through `toProviderError()` and mapped to
typed subclasses of `LLMBaseError`. The adapter handles:

- **413** — upgrade to next-larger model within the same provider, retry up to
  3 times.
- **404** — fall back to peer model (OpenRouter only) before failing over to
  next provider.
- **429** — record cooldown, skip provider, continue failover chain.
- **402 / 409** — retry with larger model or next provider.
- **Key-pool exhaustion** — `LLMProviderKeysExhaustedError` (not `any` —
  typed with snapshot).
- **All providers failed** — `LLMAllProvidersFailedError` wrapping every
  attempt.
- **Budget exceeded** — `LLMBudgetExceededError` before any token is spent;
  optional (Step 10).

Circuit breaker fails open on Redis error: the breaker logs, emits a metric,
and returns available so a flaky Redis cannot DOS LLM calls.

## Running Locally

```bash
# From repo root
npm run dev:backend

# Run llm tests only
npx jest --config backend/tsconfig.json modules/ai/llm

# With coverage
npx jest --coverage \
  --collectCoverageFrom='modules/ai/llm/**/*.ts' \
  --collectCoverageFrom='!modules/ai/llm/**/*.spec.ts' \
  modules/ai/llm
```

The adapter needs Redis (for rate limiter, key pool, circuit breaker) and
Prisma (for token usage). For local dev these are provided by the
`docker-compose up -d` services. Tests mock Redis/SDKs and do not require
network access.

## Test Coverage

282 passing tests, 0 type errors, 0 lint errors across the subtree.

| File | Stmts % | Notes |
|---|---|---|
| `model-ids.ts` | 100 | |
| `llm-observability.metrics.ts` | 100 | |
| `llm-provider-policy.ts` | 100 | |
| `model-selector.service.ts` | 100 | |
| `token-estimator.util.ts` | 100 | |
| `retry.util.ts` | 100 | |
| `token-usage.service.ts` | 100 | |
| `redis-circuit-breaker.util.ts` | 98 | |
| `circuit-breaker.util.ts` | 98 | |
| `key-pool.config.ts` | 97 | |
| `key-pool.service.ts` | 97 | |
| `rate-limiter.service.ts` | 96 | |
| `llm-response-cache.service.ts` | 91 | |
| `llm-adapter.service.ts` | 76 | SDK-calling paths tested via integration |
| `gemini/groq/openrouter.provider.ts` | 50–57 | SDK-calling paths tested via pool specs |
| `llm.errors.ts` | 65 | Error class definitions |

## Changes from prior implementation

- All `any` casts removed from source and spec files (§2d spec mock-cast
  convention).
- `toProviderError()` / `ProviderErrorLike` shared helper added; all five
  providers use it for error narrowing (§2a).
- `validateAndFixJson` LIFO close bug fixed in both `json-parser.util.ts` and
  `base-expert-agent.ts` (§2b).
- Agent result data contract changed from `Record<string, any>` to
  `Record<string, unknown>` in `agent.interface.ts` (§2c).
- Anthropic provider default model updated from retired `claude-sonnet-3.5`
  to `claude-opus-4-8`; health-check model updated from deprecated
  `claude-3-haiku-20240307` to `claude-haiku-4-5`.
- Missing unit test coverage added for `model-selector`, `token-usage`,
  `retry.util`, and `token-estimator`.
- WHAT-comments removed; JSDoc trimmed to WHY/contract content.
