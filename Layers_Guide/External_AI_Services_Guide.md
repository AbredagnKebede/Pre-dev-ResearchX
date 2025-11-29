# ResearchX External AI Services Guide

**Purpose:** Third-party AI service providers that power the AI Orchestration Layer

---

## What are External AI Services?

External AI Services are **third-party APIs** that provide AI capabilities to ResearchX. The AI Orchestration Layer calls these services to execute research tasks, generate content, and perform analysis.

**Key Characteristics:**
- Managed by third-party providers
- Pay-per-use pricing model
- API-based access
- Rate-limited by provider

---

## Architecture Position

```
AI Orchestration Layer
        ↓
External AI Services ← YOU ARE HERE
        ↓
[External Providers: OpenAI, Anthropic, Perplexity, Google]
```

---

## Core Services

### 1. **OpenAI (Primary LLM Provider)**

**Purpose:** Primary language model for all AI agents

**Models Used:**
- **GPT-4 Turbo** - Main model for Project Manager AI, Expert Agents, Integration AI
- **GPT-3.5 Turbo** - Fallback for simple tasks (cost optimization)
- **text-embedding-3-small** - Embeddings for RAG (Chat Assistant)

**API Endpoint:**
```
https://api.openai.com/v1/chat/completions
```

**Key Features:**
- JSON mode (structured outputs)
- Function calling (agent coordination)
- 128K token context window
- Streaming support

**Usage:**
```typescript
POST https://api.openai.com/v1/chat/completions
Headers:
  Authorization: Bearer {api_key}
  Content-Type: application/json

Body:
{
  "model": "gpt-4-turbo-preview",
  "messages": [
    {"role": "system", "content": "You are a market intelligence expert..."},
    {"role": "user", "content": "Analyze competitive landscape..."}
  ],
  "response_format": {"type": "json_object"},
  "temperature": 0.3
}
```

**Rate Limits:**
- Tier 1: 500 requests/minute
- Tier 2: 3,500 requests/minute
- Tier 3: 10,000 requests/minute

**Cost:**
- GPT-4 Turbo: $0.01/1K input tokens, $0.03/1K output tokens
- GPT-3.5 Turbo: $0.0005/1K input tokens, $0.0015/1K output tokens

---

### 2. **Anthropic Claude (Fallback LLM)**

**Purpose:** Secondary LLM provider for fallback scenarios

**Models Used:**
- **Claude 3 Opus** - Primary fallback (best quality)
- **Claude 3 Sonnet** - Cost-effective fallback
- **Claude 3 Haiku** - Fast, lightweight fallback

**API Endpoint:**
```
https://api.anthropic.com/v1/messages
```

**Key Features:**
- 200K token context window (longer than GPT-4)
- Excellent analytical capabilities
- Good for long-form content
- Strong safety features

**Usage:**
```typescript
POST https://api.anthropic.com/v1/messages
Headers:
  x-api-key: {api_key}
  anthropic-version: 2023-06-01
  Content-Type: application/json

Body:
{
  "model": "claude-3-opus-20240229",
  "max_tokens": 4096,
  "messages": [
    {"role": "user", "content": "Analyze competitive landscape..."}
  ]
}
```

**When Used:**
- OpenAI rate limit exceeded
- OpenAI service unavailable
- Need longer context (200K tokens)
- Cost optimization (Sonnet/Haiku)

**Rate Limits:**
- Varies by tier (typically 50-100 requests/minute)

**Cost:**
- Claude 3 Opus: $0.015/1K input tokens, $0.075/1K output tokens
- Claude 3 Sonnet: $0.003/1K input tokens, $0.015/1K output tokens

---

### 3. **Perplexity AI (Web Search)**

**Purpose:** AI-powered web search with citations for Market Intelligence AI

**Models Used:**
- **pplx-70b-online** - Real-time web search with citations
- **pplx-7b-online** - Faster, lighter option

**API Endpoint:**
```
https://api.perplexity.ai/chat/completions
```

**Key Features:**
- Real-time web search
- Automatic citation extraction
- Up-to-date information
- Source attribution

**Usage:**
```typescript
POST https://api.perplexity.ai/chat/completions
Headers:
  Authorization: Bearer {api_key}
  Content-Type: application/json

Body:
{
  "model": "pplx-70b-online",
  "messages": [
    {
      "role": "user",
      "content": "What are the top competitors in the AI fashion app market?"
    }
  ]
}
```

**Response:**
```json
{
  "choices": [
    {
      "message": {
        "content": "Based on current market data...",
        "citations": [
          {"title": "...", "url": "https://..."},
          {"title": "...", "url": "https://..."}
        ]
      }
    }
  ]
}
```

**When Used:**
- Market Intelligence AI (competitor research)
- OSINT AI (patent searches, news)
- Real-time data requirements

**Rate Limits:**
- Free tier: 5 requests/day
- Pro tier: 300 requests/day
- Enterprise: Custom limits

**Cost:**
- $0.0001 per request (approximately)

---

### 4. **Google Gemini (Additional Fallback)**

**Purpose:** Tertiary fallback option

**Models Used:**
- **Gemini Pro** - General purpose
- **Gemini Ultra** - Advanced capabilities

**API Endpoint:**
```
https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent
```

**Key Features:**
- Competitive pricing
- Good performance
- Multimodal support (future)

**When Used:**
- Both OpenAI and Anthropic unavailable
- Cost optimization scenarios

---

## Inter-Layer Communication

### AI Orchestration Layer → External AI Services

**Direction:** AI Agents → External APIs

**Protocol:** HTTPS REST API

**Request Flow:**
```
1. AI Agent prepares prompt
   ↓
2. Agent calls External AI Service API
   ↓
3. External service processes request
   ↓
4. Returns response (text, JSON, citations)
   ↓
5. Agent processes response
   ↓
6. Stores result in database
```

**Example: Market Intelligence AI → Perplexity**
```typescript
// Market Intelligence AI needs competitor data
const response = await fetch('https://api.perplexity.ai/chat/completions', {
  method: 'POST',
  headers: {
    'Authorization': `Bearer ${PERPLEXITY_API_KEY}`,
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    model: 'pplx-70b-online',
    messages: [
      {
        role: 'user',
        content: `Analyze competitors for: ${idea.title} in ${idea.industry}`
      }
    ]
  })
});

const data = await response.json();
// Extract competitors and citations from response
```

---

## Fallback Strategy

### Multi-Provider Fallback Chain

```
Primary: OpenAI GPT-4 Turbo
  ↓ (if rate limited or unavailable)
Fallback 1: Anthropic Claude 3 Opus
  ↓ (if unavailable)
Fallback 2: Anthropic Claude 3 Sonnet
  ↓ (if unavailable)
Fallback 3: Google Gemini Pro
  ↓ (if all fail)
Error handling: Return partial result, log error
```

**Implementation:**
```typescript
async function callLLM(prompt: string, options: LLMOptions): Promise<LLMResponse> {
  const providers = [
    { name: 'openai', model: 'gpt-4-turbo', call: callOpenAI },
    { name: 'anthropic', model: 'claude-3-opus', call: callAnthropic },
    { name: 'gemini', model: 'gemini-pro', call: callGemini }
  ];

  for (const provider of providers) {
    try {
      return await provider.call(prompt, options);
    } catch (error) {
      if (error.code === 'rate_limit' || error.code === 'service_unavailable') {
        console.warn(`${provider.name} failed, trying next provider...`);
        continue;
      }
      throw error;
    }
  }
  
  throw new Error('All LLM providers unavailable');
}
```

---

## Rate Limiting & Throttling

### Provider Rate Limits

| Provider | Model | Rate Limit | Strategy |
|----------|-------|------------|----------|
| OpenAI | GPT-4 Turbo | 500 req/min | Queue requests, exponential backoff |
| Anthropic | Claude 3 Opus | 50 req/min | Use as fallback, queue requests |
| Perplexity | pplx-70b | 300 req/day | Cache results, batch requests |

### Throttling Implementation

```typescript
class RateLimiter {
  private queues: Map<string, Queue> = new Map();

  async request(provider: string, fn: () => Promise<any>): Promise<any> {
    const queue = this.getQueue(provider);
    return queue.add(fn, { attempts: 3, backoff: 'exponential' });
  }
}

// Usage
await rateLimiter.request('openai', () => callOpenAI(prompt));
```

---

## Cost Management

### Token Usage Tracking

**Tool:** Helicone (LLM observability)

**Tracks:**
- Token usage per request
- Cost per request
- Provider usage distribution
- Error rates

**Example:**
```typescript
// Wrapped API call with Helicone
const response = await fetch('https://oai.hcone.ai/v1/chat/completions', {
  headers: {
    'Helicone-Auth': HELICONE_API_KEY,
    'Authorization': `Bearer ${OPENAI_API_KEY}`
  },
  // ... rest of request
});
```

### Cost Optimization Strategies

1. **Model Selection:**
   - Use GPT-4 for complex tasks
   - Use GPT-3.5 for simple tasks
   - Use Claude Sonnet for cost-sensitive operations

2. **Response Caching:**
   - Cache common queries in Redis
   - Reuse similar research results

3. **Prompt Optimization:**
   - Minimize context size
   - Use few-shot examples efficiently
   - Remove unnecessary instructions

4. **Batch Processing:**
   - Combine multiple small requests
   - Use streaming for long responses

**Estimated Monthly Costs:**
- 1,000 researches/month: ~$5,000-10,000
- 10,000 researches/month: ~$50,000-100,000

---

## Error Handling

### Common Errors

| Error Type | Cause | Handling |
|------------|-------|----------|
| **Rate Limit** | Too many requests | Queue request, retry with backoff |
| **Service Unavailable** | Provider downtime | Switch to fallback provider |
| **Invalid API Key** | Authentication issue | Alert admin, use fallback |
| **Timeout** | Request too slow | Retry with shorter timeout |
| **Quota Exceeded** | Monthly limit reached | Switch to alternative provider |

### Error Response Format

```json
{
  "error": {
    "code": "rate_limit_exceeded",
    "message": "OpenAI rate limit exceeded",
    "provider": "openai",
    "retry_after": 60,
    "fallback_used": "anthropic"
  }
}
```

---

## API Key Management

### Storage

**Location:** AWS Secrets Manager

**Rotation:** Automatic rotation every 90 days

**Access:** Services retrieve keys at runtime

```typescript
// Retrieve API key from Secrets Manager
const openaiKey = await secretsManager.getSecretValue({
  SecretId: 'researchx/openai-api-key'
}).promise();
```

### Multiple Keys

**Strategy:** Use multiple API keys per provider
- Distribute load across keys
- Higher rate limits
- Redundancy

---

## Monitoring & Observability

### Metrics Tracked

- **Request Count** - Per provider, per model
- **Token Usage** - Input/output tokens
- **Cost** - Per provider, per research
- **Latency** - Response time (p50, p95, p99)
- **Error Rate** - Failed requests percentage
- **Fallback Usage** - How often fallbacks are used

### Dashboards

- **Cost Dashboard** - Daily/monthly spending
- **Usage Dashboard** - Requests per provider
- **Performance Dashboard** - Latency and error rates

---

## Summary

**External AI Services:**
- ✅ OpenAI GPT-4 Turbo (primary LLM)
- ✅ Anthropic Claude 3 Opus (fallback LLM)
- ✅ Perplexity AI (web search with citations)
- ✅ Google Gemini (tertiary fallback)
- ✅ Multi-provider fallback chain
- ✅ Rate limiting and throttling
- ✅ Cost tracking and optimization

**Key Features:**
- Pay-per-use pricing
- API-based access
- Automatic fallbacks
- Cost monitoring

**Communication:**
- AI Orchestration Layer → External Services (HTTPS API calls)
- Response caching in Redis
- Error handling with fallbacks

---

*These external services provide the AI capabilities that power ResearchX's research generation.*

