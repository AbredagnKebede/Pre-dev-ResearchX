# ResearchX Application Service Layer Guide

**Purpose:** Business logic layer containing 9 microservices that handle core platform functionality

---

## What is the Application Service Layer?

The Application Service Layer contains **9 microservices** built with **NestJS** that implement all business logic. Each service is responsible for a specific domain and communicates with:
- **API Gateway** (receives requests)
- **AI Orchestration Layer** (delegates AI tasks)
- **Data Layer** (stores/retrieves data)
- **Other Services** (inter-service communication)

---

## Architecture Position

```
API Gateway Layer
        ↓
Application Service Layer ← YOU ARE HERE
        ↓
AI Orchestration Layer
        ↓
Data Layer (PostgreSQL, Redis, S3, etc.)
```

---

## The 9 Services

### 1. **Auth Service**
**Purpose:** User authentication and session management

**Responsibilities:**
- User registration and login
- JWT token generation and validation
- OAuth2 integration (Google, GitHub)
- Password hashing and reset
- Session management
- Refresh token rotation

**Key Operations:**
- `POST /auth/register` - Create new user account
- `POST /auth/login` - Authenticate user, return JWT
- `POST /auth/refresh` - Refresh access token
- `POST /auth/oauth/{provider}` - OAuth login
- `POST /auth/logout` - Invalidate tokens

**Data Access:**
- PostgreSQL: `users` table
- Redis: Token blacklist, session cache

---

### 2. **User Service**
**Purpose:** User profile and preference management

**Responsibilities:**
- User profile CRUD operations
- User preferences and settings
- Email verification
- Account management

**Key Operations:**
- `GET /users/me` - Get current user profile
- `PUT /users/me` - Update profile
- `GET /users/{id}` - Get user by ID (with permissions)
- `PUT /users/preferences` - Update user preferences

**Data Access:**
- PostgreSQL: `users` table

**Inter-Service Communication:**
- Calls **Billing Service** to get subscription tier
- Calls **Auth Service** for permission checks

---

### 3. **Billing Service**
**Purpose:** Subscription and payment processing

**Responsibilities:**
- Subscription management (create, update, cancel)
- Payment processing via Stripe
- Invoice generation
- Tier enforcement
- Webhook handling (Stripe events)

**Key Operations:**
- `POST /billing/subscribe` - Create subscription
- `PUT /billing/update` - Update subscription
- `POST /billing/cancel` - Cancel subscription
- `GET /billing/invoices` - List invoices
- `GET /billing/subscription` - Get current subscription

**Data Access:**
- PostgreSQL: `subscriptions` table
- External: Stripe API

**Inter-Service Communication:**
- Called by **User Service** to check tier limits
- Called by **Research Orchestrator** to validate research quota
- Updates user tier in **User Service** after payment

---

### 4. **Research Orchestrator**
**Purpose:** End-to-end research generation workflow management

**Responsibilities:**
- Receive research submission
- Coordinate with Project Manager AI
- Manage research task lifecycle
- Track progress and status
- Trigger Integration AI for synthesis
- Handle research refinement requests

**Key Operations:**
- `POST /research/submit` - Submit new research idea
- `GET /research/{id}` - Get research details
- `GET /research/{id}/status` - Get research status
- `GET /research/list` - List user's research projects
- `POST /research/{id}/refine` - Request refinement
- `DELETE /research/{id}` - Delete research

**Data Access:**
- PostgreSQL: `research_projects`, `research_tasks` tables
- Redis: Progress cache, queue management
- S3: Research attachments

**Inter-Service Communication:**
- Calls **Billing Service** to check research quota
- Calls **Project Manager AI** (AI Layer) for task decomposition
- Calls **Expert AI Agents** (AI Layer) for research execution
- Calls **Integration AI** (AI Layer) for report synthesis
- Calls **Report Generator** to trigger PDF generation
- Publishes events to **Collaboration Service** for real-time updates

**Workflow:**
```
1. Receive submission → Validate quota (Billing Service)
2. Create research project → Save to DB
3. Call Project Manager AI → Get task list
4. Create research_tasks → Save to DB
5. Queue tasks → Redis queue
6. Workers execute tasks → Call Expert AI Agents
7. Tasks complete → Call Integration AI
8. Integration AI completes → Call Report Generator
9. PDF generated → Update status, notify user
```

---

### 5. **Refinement Service**
**Purpose:** Iterative improvement handling

**Responsibilities:**
- Handle refinement requests for specific sections
- Identify affected AI agents
- Re-run only necessary agents
- Maintain version history
- Cache unchanged sections

**Key Operations:**
- `POST /research/{id}/refine` - Request refinement
- `GET /research/{id}/versions` - List versions
- `GET /research/{id}/versions/{version}` - Get specific version
- `POST /research/{id}/rollback` - Rollback to previous version

**Data Access:**
- PostgreSQL: `research_projects` (version tracking)
- S3: Versioned PDFs

**Inter-Service Communication:**
- Called by **Research Orchestrator** for refinement workflow
- Calls **AI Layer** to re-run specific agents
- Calls **Report Generator** for new PDF version

---

### 6. **Collaboration Service**
**Purpose:** Multi-user access and real-time updates

**Responsibilities:**
- Team member management (invite, remove, role assignment)
- Comment system (create, update, delete, resolve)
- Activity feed generation
- Real-time event broadcasting
- Permission validation

**Key Operations:**
- `POST /research/{id}/invite` - Invite team member
- `PUT /research/{id}/members/{userId}/role` - Update role
- `GET /research/{id}/members` - List team members
- `POST /research/{id}/comments` - Add comment
- `GET /research/{id}/comments` - List comments
- `GET /research/{id}/activity` - Get activity feed

**Data Access:**
- PostgreSQL: `team_members`, `comments`, `activity_log` tables
- Redis: Pub/Sub for real-time events

**Inter-Service Communication:**
- Called by **Research Orchestrator** for permission checks
- Publishes events to WebSocket service for real-time updates
- Calls **User Service** to validate user existence

**Real-Time Events:**
- Comment added/updated
- Team member invited/removed
- Research status changed
- Activity logged

---

### 7. **Report Generator**
**Purpose:** PDF/DOCX generation and formatting

**Responsibilities:**
- Generate PDF from research data
- Apply professional templates
- Generate charts and visualizations
- Create table of contents
- Handle multi-format exports (PDF, DOCX, HTML, Markdown)

**Key Operations:**
- `POST /reports/generate` - Generate report (internal)
- `GET /research/{id}/download` - Download PDF
- `GET /research/{id}/export/{format}` - Export in different format

**Data Access:**
- PostgreSQL: `research_projects` (for content)
- S3: Store generated PDFs

**Inter-Service Communication:**
- Called by **Research Orchestrator** after Integration AI completes
- Called by **Refinement Service** for version generation

**Technology:**
- Puppeteer (HTML → PDF)
- Chart.js/D3.js (visualizations)
- Handlebars (templates)

---

### 8. **Monitoring Service**
**Purpose:** Live market tracking and alerts

**Responsibilities:**
- Monitor competitor websites
- Track regulatory changes
- Collect market signals
- Generate alerts based on thresholds
- Send notifications (email, SMS, in-app)

**Key Operations:**
- `POST /research/{id}/monitoring/enable` - Enable monitoring
- `GET /research/{id}/monitoring/alerts` - Get alerts
- `PUT /research/{id}/monitoring/preferences` - Update preferences
- `DELETE /research/{id}/monitoring/disable` - Disable monitoring

**Data Access:**
- PostgreSQL: `monitoring_alerts` table
- External: Web scraping, API integrations

**Inter-Service Communication:**
- Called by **Research Orchestrator** to set up monitoring
- Publishes alerts to **Collaboration Service** for notifications
- Calls external APIs (Crunchbase, news APIs, etc.)

**Workers:**
- Web scraper workers (background jobs)
- Alert evaluation workers
- Notification workers

---

### 9. **Chat Assistant Service**
**Purpose:** RAG-based conversational AI for research Q&A

**Responsibilities:**
- Handle chat messages
- Retrieve relevant research sections (RAG)
- Generate AI responses with citations
- Maintain chat history
- Export chat conversations

**Key Operations:**
- `POST /research/{id}/chat` - Send chat message
- `GET /research/{id}/chat/history` - Get chat history
- `DELETE /research/{id}/chat/history` - Clear history
- `POST /research/{id}/chat/export` - Export chat

**Data Access:**
- PostgreSQL: `chat_messages` table
- Pinecone: Vector database for RAG
- S3: Research PDFs (for context)

**Inter-Service Communication:**
- Calls **AI Layer** (LLM) for response generation
- Queries Pinecone for semantic search
- Retrieves research content from **Research Orchestrator**

**RAG Flow:**
```
1. User sends message
2. Generate query embedding
3. Search Pinecone for relevant sections
4. Retrieve context from research PDF
5. Send context + message to LLM
6. Generate response with citations
7. Save to chat history
8. Return response
```

---

## Inter-Layer Communication

### 1. **Application Services ↔ API Gateway**

**Direction:** API Gateway → Services

**Protocol:** HTTP (internal network)

**Request Flow:**
```
API Gateway receives request
  ↓
Validates JWT, extracts user context
  ↓
Routes to appropriate service
  ↓
Adds headers: X-User-Id, X-User-Tier, X-User-Role
  ↓
Service processes request
  ↓
Returns response to Gateway
  ↓
Gateway adds CORS, rate limit headers
  ↓
Returns to Client
```

**Example:**
```http
GET /api/v1/research/list HTTP/1.1
Host: research-service:3002
X-User-Id: user_123
X-User-Tier: premium
X-User-Role: user
```

---

### 2. **Application Services ↔ AI Orchestration Layer**

**Direction:** Services → AI Layer

**Protocol:** HTTP (internal) or Queue-based

**Communication Pattern:**
- **Synchronous:** Direct HTTP calls for quick responses
- **Asynchronous:** Queue-based for long-running tasks

**Services that call AI Layer:**
- **Research Orchestrator** → Project Manager AI, Expert AI Agents, Integration AI
- **Chat Assistant** → LLM for response generation

**Example:**
```typescript
// Research Orchestrator calls Project Manager AI
POST /ai/project-manager/decompose
{
  "idea": "...",
  "context": {...}
}

// Response
{
  "tasks": [...],
  "estimated_time": 3600
}
```

---

### 3. **Application Services ↔ Data Layer**

**Direction:** Services → Data Layer

**Databases Used:**
- **PostgreSQL:** Primary relational data
- **Redis:** Caching, queues, sessions
- **S3:** File storage (PDFs, attachments)
- **Pinecone:** Vector database (RAG)
- **MongoDB:** Analytics, logs

**Example:**
```typescript
// Service queries PostgreSQL
const research = await prisma.research_projects.findUnique({
  where: { id: researchId }
});

// Service caches in Redis
await redis.set(`research:${researchId}`, JSON.stringify(research), 'EX', 3600);

// Service uploads to S3
await s3.upload({
  Bucket: 'researchx-documents',
  Key: `mrp/${researchId}/v1/master.pdf`,
  Body: pdfBuffer
});
```

---

## Intra-Layer Communication (Service-to-Service)

### Communication Patterns

#### 1. **Direct HTTP Calls**
**Use Case:** Synchronous operations, immediate response needed

**Example:**
```typescript
// Research Orchestrator calls Billing Service
const subscription = await billingService.getSubscription(userId);
if (subscription.researchCount >= subscription.limit) {
  throw new Error('Research quota exceeded');
}
```

**Services:**

- Research Orchestrator → Billing Service (quota check)
- Collaboration Service → User Service (user validation)
- Research Orchestrator → Collaboration Service (permission check)

---

#### 2. **Event-Driven (Pub/Sub)**
**Use Case:** Asynchronous operations, decoupled services

**Example:**
```typescript
// Research Orchestrator publishes event
await redis.publish('research:completed', {
  researchId: 'res_123',
  userId: 'user_456',
  status: 'completed'
});

// Collaboration Service subscribes
redis.subscribe('research:completed', (data) => {
  // Update activity feed
  // Notify team members
});
```

**Events:**
- `research:submitted` - New research created
- `research:completed` - Research generation finished
- `research:refined` - Refinement completed
- `comment:added` - New comment added
- `member:invited` - Team member invited

---

#### 3. **Queue-Based (BullMQ)**
**Use Case:** Long-running tasks, background processing

**Example:**
```typescript
// Research Orchestrator queues PDF generation
await pdfQueue.add('generate-pdf', {
  researchId: 'res_123',
  version: 1
});

// Report Generator worker processes
pdfQueue.process('generate-pdf', async (job) => {
  const { researchId, version } = job.data;
  await generatePDF(researchId, version);
});
```

**Queues:**
- `research:submissions` - New research jobs
- `pdf:generation` - PDF generation jobs
- `monitoring:scrape` - Web scraping tasks
- `notifications:email` - Email notifications

---

### Service Dependency Graph

```
Auth Service
  └─→ (independent)

User Service
  ├─→ Auth Service (permission checks)
  └─→ Billing Service (get tier)

Billing Service
  └─→ (independent, external: Stripe)

Research Orchestrator
  ├─→ Billing Service (quota check)
  ├─→ AI Layer (Project Manager, Expert Agents, Integration AI)
  ├─→ Report Generator (PDF generation)
  ├─→ Collaboration Service (permissions, events)
  └─→ Refinement Service (refinement requests)

Refinement Service
  ├─→ Research Orchestrator (get research data)
  ├─→ AI Layer (re-run agents)
  └─→ Report Generator (new PDF version)

Collaboration Service
  ├─→ User Service (validate users)
  └─→ Research Orchestrator (permission checks)

Report Generator
  └─→ Research Orchestrator (get research data)

Monitoring Service
  ├─→ Research Orchestrator (get research context)
  └─→ Collaboration Service (send alerts)

Chat Assistant
  ├─→ Research Orchestrator (get research data)
  └─→ AI Layer (LLM for responses)
```

---

## Technology Stack

| Component | Technology | Justification |
|-----------|------------|---------------|
| **Framework** | **NestJS** | TypeScript-native, modular, excellent for microservices |
| **Language** | **TypeScript** | Type safety, better DX |
| **ORM** | **Prisma** | Type-safe database access, migrations |
| **Queue** | **BullMQ** | Redis-based, reliable, supports priorities |
| **WebSocket** | **Socket.io** | Real-time communication |
| **PDF** | **Puppeteer** | HTML → PDF conversion |
| **Validation** | **class-validator** | DTO validation |

---

## Request Flow Example: Research Submission

```
1. Client → API Gateway
   POST /api/v1/research/submit
   
2. API Gateway → Research Orchestrator
   - Validates JWT
   - Adds user context headers
   - Routes to Research Orchestrator
   
3. Research Orchestrator → Billing Service
   - Checks research quota
   - Validates subscription tier
   
4. Research Orchestrator → Database
   - Creates research_projects record
   - Status: "submitted"
   
5. Research Orchestrator → Queue
   - Adds job to research:submissions queue
   
6. Worker picks up job
   - Updates status: "processing"
   
7. Worker → Project Manager AI
   - Sends idea for decomposition
   - Receives task list
   
8. Worker → Database
   - Creates research_tasks records
   
9. Worker → Expert AI Agents (parallel)
   - Executes research tasks
   - Stores results
   
10. Worker → Integration AI
    - Synthesizes all sections
    - Generates final report
    
11. Worker → Report Generator
    - Triggers PDF generation
    - Uploads to S3
    
12. Report Generator → Database
    - Updates research_projects: status="completed", mrp_url
    
13. Report Generator → Collaboration Service
    - Publishes "research:completed" event
    
14. Collaboration Service → WebSocket
    - Broadcasts to team members
    
15. Response flows back to Client
    - Research Orchestrator → API Gateway → Client
```

---

## Error Handling

### Service-Level Errors

**Standard Error Response:**
```json
{
  "error": {
    "code": "RESEARCH_QUOTA_EXCEEDED",
    "message": "You have reached your research limit for this month",
    "details": {
      "current": 5,
      "limit": 5,
      "tier": "basic"
    }
  },
  "timestamp": "2024-01-15T10:30:00Z",
  "request_id": "req_abc123"
}
```

**Error Propagation:**
- Service throws domain-specific error
- API Gateway catches and formats
- Returns standardized error to client

---

## Summary

**Application Service Layer:**
- ✅ 9 microservices handling business logic
- ✅ Built with NestJS (TypeScript)
- ✅ Communicates with API Gateway, AI Layer, Data Layer
- ✅ Inter-service communication via HTTP, Events, Queues
- ✅ Each service is independently deployable
- ✅ Domain-driven design (each service owns a domain)

**Key Services:**
1. Auth Service - Authentication
2. User Service - User management
3. Billing Service - Subscriptions
4. Research Orchestrator - Core workflow
5. Refinement Service - Iterative improvements
6. Collaboration Service - Team features
7. Report Generator - PDF generation
8. Monitoring Service - Market tracking
9. Chat Assistant - AI Q&A

**Communication:**
- **Inter-Layer:** HTTP (API Gateway), HTTP/Queue (AI Layer), Database (Data Layer)
- **Intra-Layer:** HTTP (direct calls), Pub/Sub (events), Queue (background jobs)

---

*This layer implements all business logic and orchestrates the research generation workflow.*

