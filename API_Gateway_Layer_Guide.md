# ResearchX API Gateway Layer Guide

**Purpose:** Single entry point for all client requests, handling authentication, rate limiting, routing, and logging

---

## What is the API Gateway Layer?

The API Gateway sits between the **Client Layer** and **Application Service Layer**, acting as a reverse proxy that:
- Routes requests to appropriate backend services
- Handles cross-cutting concerns (auth, rate limiting, logging)
- Provides a unified API interface

---

## Architecture Position

```
Client Layer (React Apps)
        ↓ HTTPS/WebSocket
API Gateway Layer ← YOU ARE HERE
        ↓
Application Service Layer (NestJS Services)
```

---

## Core Components

### 1. **Request Router**
- Routes requests to correct backend service based on URL path
- Example: `/api/v1/research/*` → Research Service

### 2. **Authentication Middleware**
- Validates JWT tokens
- Extracts user info from tokens
- Handles OAuth2 flows

### 3. **Rate Limiting**
- Enforces per-tier request limits
- Prevents API abuse
- Uses Redis for counters

### 4. **Request/Response Logging**
- Logs all API requests
- Tracks performance metrics
- Security audit trail

### 5. **Load Balancer**
- Distributes traffic across service instances
- Health checks for service availability

---

## Technology Stack

| Component | Technology | Justification |
|-----------|------------|---------------|
| **Gateway** | **AWS API Gateway** | Managed service, auto-scaling, built-in features |
| **Alternative** | **Kong** | Open-source, self-hosted option |
| **Rate Limiting** | **Redis (ElastiCache)** | Fast counters, distributed |
| **Logging** | **CloudWatch + Elasticsearch** | Centralized logs, searchable |

**Why AWS API Gateway?**
- Managed service (no infrastructure management)
- Built-in rate limiting, caching, API versioning
- Auto-scaling
- Integrated with AWS ecosystem
- Cost-effective for variable traffic

---

## Request Flow

### Step-by-Step Process

```
1. Client sends request
            ↓
2. API Gateway receives request
            ↓
3. Authentication Check
   - Extract JWT from Authorization header
   - Validate token signature
   - Check token expiry
   - Extract user info (user_id, tier, role)
            ↓
4. Rate Limiting Check
   - Check Redis counter: api:rate_limit:{user_id}:{endpoint}
   - Compare against tier limits
   - Reject if exceeded (429 Too Many Requests)
            ↓
5. Request Routing
   - Parse URL path
   - Route to appropriate service:
     * /api/v1/auth/* → Auth Service
     * /api/v1/research/* → Research Orchestrator
     * /api/v1/billing/* → Billing Service
            ↓
6. Forward Request
   - Add user context to headers
   - Forward to backend service
           ↓
7. Receive Response
   - Log response
   - Add CORS headers
   - Return to client
```

---

## Communication Interfaces

### 1. **Client Layer → API Gateway**

**Protocol:** HTTPS (REST) / WSS (WebSocket)

**Request Format:**
```http
GET /api/v1/research/list HTTP/1.1
Host: api.researchx.com
Authorization: Bearer {jwt_token}
Content-Type: application/json
```

**Response Format:**
```json
{
  "data": [...],
  "meta": {
    "total": 10,
    "page": 1
  }
}
```

**WebSocket Connection:**
```typescript
// Client connects to gateway
wss://api.researchx.com/ws/research/{id}/progress

// Gateway forwards to WebSocket service
```

---

### 2. **API Gateway → Application Services**

**Protocol:** HTTP (internal network)

**Request Forwarding:**
```http
GET /research/list HTTP/1.1
Host: research-service.internal
X-User-Id: {user_id}
X-User-Tier: premium
X-User-Role: user
```

**Service Routing Table:**
| Path Pattern | Backend Service | Internal URL |
|--------------|-----------------|--------------|
| `/api/v1/auth/*` | Auth Service | `http://auth-service:3001` |
| `/api/v1/research/*` | Research Orchestrator | `http://research-service:3002` |
| `/api/v1/billing/*` | Billing Service | `http://billing-service:3003` |
| `/api/v1/users/*` | User Service | `http://user-service:3004` |
| `/api/v1/admin/*` | Admin Service | `http://admin-service:3005` |

---

## Key Features

### 1. Authentication & Authorization

**JWT Validation:**
- Validates token signature using secret key
- Checks expiration
- Extracts user claims (user_id, email, tier, role)

**OAuth2 Support:**
- Handles OAuth redirects (Google, GitHub)
- Exchanges authorization codes for tokens

**Token Structure:**
```json
{
  "sub": "user_uuid",
  "email": "user@example.com",
  "tier": "premium",
  "role": "user",
  "iat": 1699000000,
  "exp": 1699003600
}
```

**Authorization:**
- Checks user role for admin endpoints
- Validates project-level permissions (forwarded to services)

---

### 2. Rate Limiting

**Per-Tier Limits:**
| Tier | Requests/Minute | Requests/Hour |
|------|----------------|---------------|
| Free | 30 | 1,000 |
| Basic | 100 | 5,000 |
| Premium | 300 | 20,000 |
| Enterprise | 1,000 | 100,000 |

**Implementation:**
```typescript
// Redis counter
key: `api:rate_limit:${userId}:${endpoint}:${timeWindow}`
value: request_count
TTL: 1 hour
```

**Response on Limit Exceeded:**
```json
{
  "error": "Rate limit exceeded",
  "retry_after": 60,
  "limit": 100,
  "remaining": 0
}
```
HTTP Status: `429 Too Many Requests`

---

### 3. Request Routing

**Path-Based Routing:**
- `/api/v1/auth/*` → Auth Service
- `/api/v1/research/*` → Research Orchestrator
- `/api/v1/billing/*` → Billing Service
- `/api/v1/admin/*` → Admin Service (requires admin role)

**Load Balancing:**
- Round-robin across service instances
- Health check: `/health` endpoint on each service
- Automatic failover if service unavailable

---

### 4. API Versioning

**URL-Based Versioning:**
- `/api/v1/*` - Current version
- `/api/v2/*` - Future version
- Maintains backward compatibility

**Version Headers:**
```http
X-API-Version: v1
Accept: application/vnd.researchx.v1+json
```

---

### 5. Request/Response Transformation

**Request Enrichment:**
- Adds user context to headers:
  - `X-User-Id`
  - `X-User-Tier`
  - `X-User-Role`
- Adds request ID for tracing

**Response Transformation:**
- Adds CORS headers
- Standardizes error format
- Adds rate limit headers:
  - `X-RateLimit-Limit`
  - `X-RateLimit-Remaining`
  - `X-RateLimit-Reset`

---

### 6. Logging & Monitoring

**Request Logging:**
```json
{
  "timestamp": "2024-01-15T10:30:00Z",
  "method": "GET",
  "path": "/api/v1/research/list",
  "user_id": "user_123",
  "tier": "premium",
  "status_code": 200,
  "response_time_ms": 45,
  "ip_address": "192.168.1.1"
}
```

**Metrics Tracked:**
- Request count per endpoint
- Response times (p50, p95, p99)
- Error rates
- Rate limit hits

**Storage:**
- CloudWatch Logs (AWS)
- Elasticsearch (searchable logs)

---

## WebSocket Handling

### WebSocket Flow

```
1. Client connects: wss://api.researchx.com/ws/research/{id}/progress
                ↓
2. API Gateway validates JWT from connection handshake
                ↓
3. Gateway forwards to WebSocket Service
                ↓
4. WebSocket Service joins user to room
                ↓
5. Real-time events forwarded back through gateway
                ↓
6. Client receives events
```

**WebSocket Endpoints:**
- `/ws/research/{id}/progress` - Research progress updates
- `/ws/research/{id}/collaboration` - Collaboration events
- `/ws/notifications` - User notifications

---

## Error Handling

### Standard Error Response

```json
{
  "error": {
    "code": "RATE_LIMIT_EXCEEDED",
    "message": "Rate limit exceeded. Try again in 60 seconds.",
    "details": {
      "limit": 100,
      "remaining": 0,
      "retry_after": 60
    }
  },
  "timestamp": "2024-01-15T10:30:00Z",
  "request_id": "req_abc123"
}
```

### HTTP Status Codes

| Code | Meaning | Example |
|------|---------|---------|
| 200 | Success | Request processed |
| 401 | Unauthorized | Invalid/missing JWT |
| 403 | Forbidden | Insufficient permissions |
| 429 | Rate Limited | Too many requests |
| 500 | Server Error | Backend service error |
| 503 | Service Unavailable | Backend service down |

---

## Security Features

### 1. **HTTPS Enforcement**
- All traffic encrypted (TLS 1.3)
- Redirects HTTP → HTTPS

### 2. **CORS Configuration**
```typescript
{
  "allowed_origins": ["https://app.researchx.com"],
  "allowed_methods": ["GET", "POST", "PUT", "DELETE"],
  "allowed_headers": ["Authorization", "Content-Type"],
  "max_age": 3600
}
```

### 3. **Request Size Limits**
- Max body size: 10MB
- Max header size: 8KB

### 4. **IP Whitelisting** (Optional)
- Admin endpoints can restrict to specific IPs
- DDoS protection via AWS WAF

---

## Performance Optimizations

### 1. **Response Caching**
- Cache GET requests for public endpoints
- Cache duration: 5 minutes
- Cache key: `{endpoint}:{params}`

### 2. **Connection Pooling**
- Reuse connections to backend services
- Max connections per service: 100

### 3. **Request Timeout**
- Gateway timeout: 30 seconds
- Backend service timeout: 25 seconds

---

## Configuration Example

### AWS API Gateway Configuration

```yaml
api_name: researchx-api
version: v1
base_path: /api/v1

routes:
  - path: /auth/*
    service: auth-service
    rate_limit: 100/min
    auth_required: false  # Public endpoints
    
  - path: /research/*
    service: research-service
    rate_limit: tier-based
    auth_required: true
    
  - path: /admin/*
    service: admin-service
    rate_limit: 1000/min
    auth_required: true
    role_required: admin
```

---

## Summary

**API Gateway Layer:**
- ✅ Single entry point for all API requests
- ✅ Handles authentication (JWT validation)
- ✅ Enforces rate limiting per tier
- ✅ Routes requests to backend services
- ✅ Logs all requests/responses
- ✅ Provides unified error handling
- ✅ Manages WebSocket connections
- ✅ Adds security headers (CORS, HTTPS)

**Communication:**
- **Client → Gateway:** HTTPS/WSS with JWT tokens
- **Gateway → Services:** Internal HTTP with user context headers

**Key Technologies:**
- AWS API Gateway (managed) or Kong (self-hosted)
- Redis for rate limiting
- CloudWatch/Elasticsearch for logging

---

*This layer ensures security, scalability, and observability for all API traffic in ResearchX.*
