# ResearchX - Preliminary Design Review (PDR) Document

**Document Version:** 1.0  
**Project:** ResearchX - AI-Powered Comprehensive Business Idea Research Platform  
**Status:** Initial Design Review

---

## Document Control

| Version | Date | Author | Changes |
|---------|------|--------|---------|
| 1.0 | Nov 2, 2025 | Development Team | Initial PDR document |

---

## I. PROJECT OVERVIEW

### 1.1 Purpose

ResearchX is an intelligent research automation platform that transforms raw business or any other ideas into actionable, publication-ready research reports. The system addresses a critical problem for aspiring entrepreneurs and innovators: **the inability to efficiently conduct comprehensive, multi-dimensional research on their ideas before taking action.**

**Core Value Proposition:**
- Reduces comprehensive research time from weeks to hours
- Provides multi-dimensional analysis (market, technical, financial, legal, risk, ...etc)
- Delivers actionable, structured insights via Master Research PDF (MRP)
- Enables iterative refinement and collaborative research

### 1.2 Scope

**In Scope:**
- Multi-agent AI orchestration system for research generation
- 10+ specialized AI agents for domain-specific research
- User authentication and project management
- PDF generation and report delivery
- Iterative refinement system
- Collaborative workspace (multi-user access)
- Benchmark scoring and comparison tools
- AI chat assistant for research Q&A
- Action plan generator
- Live market monitoring system
- White-label report generation
- OSINT (Open-Source Intelligence) integration
- Expert human review marketplace

**Out of Scope (Current Phase):**
- Actual business plan execution/implementation
- Direct connection to funding platforms
- Real-time video consultations (Phase 2)
- Mobile native applications (MVP is web-based)
- Blockchain-based IP protection

### 1.3 Background & Context

**Market Problem:**
1. **Market Blindness:** Entrepreneurs lack understanding of competitors and market size
2. **Regulatory Confusion:** Unclear legal requirements and location-specific compliance
3. **Resource Uncertainty:** Unknown capital and team requirements
4. **Implementation Paralysis:** No clear roadmap from idea to execution
5. **Time Constraints:** Traditional research takes weeks or months
6. **Knowledge Gaps:** Missing expertise across multiple domains

**Solution Approach:**
- Hierarchical AI orchestration where a "Project Manager AI" decomposes user ideas
- Specialized AI agents handle domain-specific research independently
- Integration AI synthesizes outputs into cohesive Master Research PDF (MRP)
- Analogy: Skyscraper construction model with specialized contractors

---

## II. REQUIREMENTS TRACEABILITY

### 2.1 Functional Requirements

| ID | Category | Requirement | Priority | Dependencies |
|----|----------|-------------|----------|--------------|
| FR-001 | User Management | User registration via email/OAuth (Google, GitHub) | Critical | Auth system |
| FR-002 | User Management | Multi-tier subscription management (Free, Basic, Premium, Enterprise) | Critical | Payment integration |
| FR-003 | Idea Intake | Structured form for idea submission with required/optional fields | Critical | None |
| FR-004 | Idea Intake | Support for file uploads (reference documents, sketches) | High | File storage |
| FR-005 | AI Orchestration | Project Manager AI decomposes ideas into sub-tasks | Critical | LLM API |
| FR-006 | AI Orchestration | Route sub-tasks to 10+ specialized AI agents | Critical | FR-005 |
| FR-007 | AI Agents | Market Intelligence AI - competitive analysis | Critical | Web search API |
| FR-008 | AI Agents | Consumer Psychology AI - audience profiling | Critical | LLM API |
| FR-009 | AI Agents | Engineering AI - technical feasibility | Critical | LLM API |
| FR-010 | AI Agents | Legal/Policy AI - regulatory compliance | Critical | Legal databases |
| FR-011 | AI Agents | Finance AI - financial modeling | Critical | LLM API |
| FR-012 | AI Agents | Marketing AI - go-to-market strategy | Critical | LLM API |
| FR-013 | AI Agents | Risk Analysis AI - risk assessment | Critical | LLM API |
| FR-014 | Report Generation | Pre-Production Research PDF (PRP) assembly | Critical | FR-006 |
| FR-015 | Report Generation | Integration AI synthesizes PRP into MRP | Critical | FR-014 |
| FR-016 | Report Generation | Professional PDF formatting with charts/graphs | Critical | PDF library |
| FR-017 | Refinement System | Section-specific refinement requests | High | FR-015 |
| FR-018 | Refinement System | Version control for research iterations | High | Database |
| FR-019 | Collaboration | Multi-user access with role-based permissions | High | Auth system |
| FR-020 | Collaboration | Comment threads on report sections | Medium | Database |
| FR-021 | Collaboration | Activity log and version history | Medium | Database |
| FR-022 | Benchmark Scoring | 5-dimension scoring system (1-10 scale) | High | ML model |
| FR-023 | Benchmark Scoring | Anonymous benchmarking against database | Medium | Analytics DB |
| FR-024 | AI Assistant | RAG-based chat for research Q&A | High | Vector DB |
| FR-025 | AI Assistant | Scenario analysis ("what-if" questions) | Medium | LLM API |
| FR-026 | Action Planning | Gantt chart generation from MRP | Medium | Planning lib |
| FR-027 | Action Planning | Export to project management tools | Low | External APIs |
| FR-028 | Monitoring | Live competitor tracking alerts | Medium | Web scraping |
| FR-029 | Monitoring | Regulatory update notifications | Medium | News APIs |
| FR-030 | White-Label | Custom branding for reports | Medium | PDF templates |
| FR-031 | Portfolio | Multi-idea storage and comparison | Medium | Database |
| FR-032 | OSINT | Patent database integration | Low | USPTO API |
| FR-033 | OSINT | Government grant database searches | Low | Grant APIs |
| FR-034 | Expert Review | Human expert matching and review workflow | Low | Marketplace |

### 2.2 Non-Functional Requirements

| ID | Category | Requirement | Target Metric | Priority |
|----|----------|-------------|---------------|----------|
| NFR-001 | Performance | PDF generation time | < 5 minutes for complete MRP | Critical |
| NFR-002 | Performance | API response time | < 500ms (p95) | High |
| NFR-003 | Performance | Dashboard load time | < 2 seconds | High |
| NFR-004 | Scalability | Concurrent users | 1000+ simultaneous | High |
| NFR-005 | Scalability | Research generation queue | Handle 100+ concurrent jobs | High |
| NFR-006 | Availability | System uptime | 99.5% | Critical |
| NFR-007 | Security | Data encryption | AES-256 at rest, TLS 1.3 in transit | Critical |
| NFR-008 | Security | Authentication | JWT with refresh tokens | Critical |
| NFR-009 | Security | API rate limiting | Per tier limits | High |
| NFR-010 | Compliance | GDPR compliance | Full data portability/deletion | Critical |
| NFR-011 | Compliance | SOC 2 Type II | Within 12 months | Medium |
| NFR-012 | Usability | Form completion time | < 5 minutes | High |
| NFR-013 | Usability | Mobile responsiveness | All screens | High |
| NFR-014 | Reliability | Error rate | < 0.1% for research generation | Critical |
| NFR-015 | Maintainability | Code coverage | > 80% | Medium |
| NFR-016 | Maintainability | API documentation | OpenAPI 3.0 spec | High |

### 2.3 Assumptions & Dependencies

**Assumptions:**
1. Users have clear idea descriptions (minimum 200 words)
2. LLM APIs (OpenAI/Anthropic) maintain 99.9% availability
3. Users accept AI-generated research as directional, not legal/financial advice
4. Payment processing handled by third-party (Stripe)
5. Average research generation takes 3-5 minutes
6. Users primarily access via desktop browsers (mobile secondary)

**External Dependencies:**

| Dependency | Type | Criticality | Mitigation |
|------------|------|-------------|------------|
| OpenAI GPT-4 API | LLM Service | Critical | Fallback to Claude, maintain API key rotation |
| Anthropic Claude API | LLM Service | High | Secondary provider |
| Stripe | Payment Processing | Critical | Well-established, 99.99% uptime SLA |
| SendGrid | Email Delivery | High | Fallback to AWS SES |
| AWS S3 | File Storage | Critical | Multi-region replication |
| PostgreSQL | Database | Critical | RDS with automated backups |
| Redis | Caching/Queue | High | ElastiCache with replication |
| Perplexity AI | Web Search | Medium | Fallback to SerpAPI |
| Pinecone | Vector DB | Medium | Can switch to Weaviate |

**Internal Dependencies:**

| Component | Depends On | Type |
|-----------|------------|------|
| Integration AI | All Expert AIs | Sequential |
| PDF Generator | Integration AI | Sequential |
| Benchmark Scoring | Research Data | Data |
| Chat Assistant | Vector DB + MRP | Data |
| Monitoring System | External APIs | Service |
| Action Planner | MRP Content | Data |

---

## III. SYSTEM ARCHITECTURE

### 3.1 High-Level Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                         CLIENT LAYER                            │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐           │
│  │  Web App     │  │  Dashboard   │  │  Admin Panel │           │
│  │  (React)     │  │  (React)     │  │  (React)     │           │
│  └──────────────┘  └──────────────┘  └──────────────┘           │
└─────────────────────────────────────────────────────────────────┘
                              ↓ HTTPS/WebSocket
┌─────────────────────────────────────────────────────────────────┐
│                      API GATEWAY LAYER                          │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │  API Gateway (Kong/AWS API Gateway)                      │   │
│  │  - Authentication │ Rate Limiting │ Logging              │   │
│  └──────────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────┘
                              ↓
┌─────────────────────────────────────────────────────────────────┐
│                   APPLICATION SERVICE LAYER                     │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐              │
│  │   Auth      │  │   User      │  │  Billing    │              │  
│  │  Service    │  │  Service    │  │  Service    │              │
│  └─────────────┘  └─────────────┘  └─────────────┘              │  
│                                                                 │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐              │
│  │  Research   │  │  Refinement │  │  Collab     │              │
│  │ Orchestrator│  │  Service    │  │  Service    │              │
│  └─────────────┘  └─────────────┘  └─────────────┘              │
│                                                                 │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐              │
│  │   Report    │  │  Monitoring │  │   Chat      │              │
│  │  Generator  │  │   Service   │  │ Assistant   │              │
│  └─────────────┘  └─────────────┘  └─────────────┘              │
└─────────────────────────────────────────────────────────────────┘
                              ↓
┌─────────────────────────────────────────────────────────────────┐
│                    AI ORCHESTRATION LAYER                       │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │              Project Manager AI (Orchestrator)           │   │
│  └──────────────────────────────────────────────────────────┘   │
│               ↓                ↓                ↓               │
│      ┌──────────────┐  ┌──────────────┐  ┌──────────────┐       │
│      │   Market     │  │  Consumer    │  │ Engineering  │       │
│      │Intelligence  │  │ Psychology   │  │      AI      │       │
│      │      AI      │  │      AI      │  │              │       │
│      └──────────────┘  └──────────────┘  └──────────────┘       │
│                                                                 │
│      ┌──────────────┐  ┌──────────────┐  ┌──────────────┐       │
│      │  Legal/      │  │   Finance    │  │  Marketing   │       │
│      │  Policy AI   │  │      AI      │  │      AI      │       │
│      └──────────────┘  └──────────────┘  └──────────────┘       │
│                                                                 │
│      ┌──────────────┐  ┌──────────────┐  ┌──────────────┐       │
│      │ Risk Analysis│  │    OSINT     │  │ Integration  │       │
│      │      AI      │  │      AI      │  │      AI      │       │
│      └──────────────┘  └──────────────┘  └──────────────┘       │
└─────────────────────────────────────────────────────────────────┘
                              ↓
┌─────────────────────────────────────────────────────────────────┐
│                    EXTERNAL AI SERVICES                         │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐           │
│  │  OpenAI      │  │  Anthropic   │  │  Perplexity  │           │
│  │  GPT-4       │  │   Claude     │  │     AI       │           │
│  └──────────────┘  └──────────────┘  └──────────────┘           │
└─────────────────────────────────────────────────────────────────┘
                              ↓
┌─────────────────────────────────────────────────────────────────┐
│                      DATA & STORAGE LAYER                       │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐              │
│  │ PostgreSQL  │  │   Redis     │  │  Pinecone   │              │
│  │   (RDS)     │  │ (ElastiCache│  │ (Vector DB) │              │
│  └─────────────┘  └─────────────┘  └─────────────┘              │
│                                                                 │
  │  ┌─────────────┐  ┌──────────────┐                              │
  │  │   AWS S3    │  │ OpenSearch*  │                              │
  │  │ (Documents) │  │   (Logs)     │                              │
  │  └─────────────┘  └──────────────┘                              │
└─────────────────────────────────────────────────────────────────┘
                              ↓
┌─────────────────────────────────────────────────────────────────┐
│                    MESSAGE QUEUE & WORKERS                      │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │              RabbitMQ / AWS SQS                          │   │
│  └──────────────────────────────────────────────────────────┘   │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐              │
│  │  Research   │  │     PDF     │  │  Monitoring │              │
│  │   Workers   │  │   Workers   │  │   Workers   │              │
│  └─────────────┘  └─────────────┘  └─────────────┘              │
└─────────────────────────────────────────────────────────────────┘
```

### 3.2 Subsystem Designs

#### 3.2.1 Research Orchestration Subsystem

**Purpose:** Manages the end-to-end research generation workflow

**Components:**
1. **Project Manager AI Service**
   - Input: User idea submission
   - Responsibilities:
     - Analyze idea complexity and scope
     - Decompose into specialized sub-tasks
     - Assign tasks to Expert AIs
     - Define success criteria
     - Coordinate execution sequence
   - Output: Task assignment manifest

2. **Expert AI Agent Pool**
   - 10+ specialized AI agents
   - Each agent:
     - Receives isolated sub-task context
     - Executes domain-specific research
     - Returns structured report (JSON + Markdown)
   - Agents run in parallel when possible

3. **Integration AI Service**
   - Input: Complete PRP (all sub-reports)
   - Responsibilities:
     - Identify redundancies/contradictions
     - Add cross-references
     - Ensure narrative coherence
     - Generate executive summary
     - Format final document
   - Output: Master Research PDF (MRP)

**Data Flow:**
```
User Submission → Project Manager AI → Task Queue → Expert AIs (parallel)
                                                          ↓
                     Integration AI ← PRP Assembly ← Sub-Reports
                            ↓
                      PDF Generator → S3 Storage → User Notification
```

#### 3.2.2 User Management Subsystem

**Components:**
- Authentication service (JWT-based)
- Authorization service (RBAC)
- User profile management
- Subscription tier management
- Team/collaboration management

**Key Entities:**
- User (account, email, password hash, OAuth tokens)
- Subscription (tier, status, billing cycle)
- Team (owner, members, roles)
- Permissions (read, write, admin, billing)

#### 3.2.3 Report Generation Subsystem

**Components:**
1. **Template Engine**
   - Pre-defined MRP sections
   - Dynamic content insertion
   - Chart/graph generation
   - Citation management

2. **PDF Generator**
   - HTML → PDF conversion
   - Professional styling
   - Table of contents generation
   - Page numbering and headers

3. **Version Control**
   - Track all iterations
   - Delta comparison
   - Rollback capability

#### 3.2.4 Collaboration Subsystem

**Components:**
- Real-time comment system
- Activity feed
- Role-based access control
- Notification system (email + in-app)
- WebSocket server for live updates

#### 3.2.5 Monitoring & Alerts Subsystem

**Components:**
1. **Web Scraper Workers**
   - Monitor competitor websites
   - Track news mentions
   - Detect pricing changes

2. **Regulatory Tracker**
   - Government website monitoring
   - Legal database subscriptions
   - Industry publication feeds

3. **Alert Engine**
   - Threshold-based triggers
   - User preference filtering
   - Multi-channel delivery (email, SMS, in-app)

### 3.3 Interface Control

#### 3.3.1 REST API Endpoints

**Authentication**
```
POST   /api/v1/auth/register
POST   /api/v1/auth/login
POST   /api/v1/auth/logout
POST   /api/v1/auth/refresh
POST   /api/v1/auth/oauth/{provider}  # Google, GitHub
GET    /api/v1/auth/me
PUT    /api/v1/auth/password
POST   /api/v1/auth/forgot-password
POST   /api/v1/auth/reset-password
POST   /api/v1/auth/verify-email
POST   /api/v1/auth/resend-verification
DELETE /api/v1/users/me
```

**Research Management**
```
POST   /api/v1/research/submit
GET    /api/v1/research/{id}
GET    /api/v1/research/{id}/status
GET    /api/v1/research/{id}/download
POST   /api/v1/research/{id}/export
POST   /api/v1/research/{id}/refine
GET    /api/v1/research/{id}/versions
POST   /api/v1/research/{id}/rollback
GET    /api/v1/research/{id}/activity
GET    /api/v1/research/list
DELETE /api/v1/research/{id}
```

**Collaboration**
```
POST   /api/v1/research/{id}/invite
POST   /api/v1/research/invites/accept
POST   /api/v1/research/{id}/invites/{inviteId}/revoke
POST   /api/v1/research/{id}/invites/{inviteId}/resend
PUT    /api/v1/research/{id}/members/{userId}/role
GET    /api/v1/research/{id}/members
DELETE /api/v1/research/{id}/members/{userId}
POST   /api/v1/research/{id}/comments
GET    /api/v1/research/{id}/comments
PUT    /api/v1/research/{id}/comments/{commentId}
DELETE /api/v1/research/{id}/comments/{commentId}
GET    /api/v1/research/{id}/activity
```

**Portfolio & Comparison**
```
GET    /api/v1/portfolio
POST   /api/v1/portfolio/compare
GET    /api/v1/portfolio/analytics
```

**AI Chat Assistant**
```
POST   /api/v1/research/{id}/chat
GET    /api/v1/research/{id}/chat/history
```

**Monitoring**
```
POST   /api/v1/research/{id}/monitoring/enable
GET    /api/v1/research/{id}/monitoring/alerts
PUT    /api/v1/research/{id}/monitoring/alerts/{alertId}/read
PUT    /api/v1/research/{id}/monitoring/preferences
DELETE /api/v1/research/{id}/monitoring/disable
```

**Files & Uploads (MVP)**
```
POST   /api/v1/files/presign-upload        # returns S3 presigned URL + attachment_id
POST   /api/v1/files/complete-upload       # finalize metadata, optional checksum validation
GET    /api/v1/files/{attachmentId}        # metadata (authz enforced)
```

**Billing**
```
POST   /api/v1/billing/subscribe
PUT    /api/v1/billing/update
POST   /api/v1/billing/cancel
GET    /api/v1/billing/invoices
GET    /api/v1/billing/subscription
POST   /api/v1/billing/webhooks/stripe
```

**Ops Endpoints (MVP)**
```
GET    /api/v1/health
GET    /api/v1/ready
GET    /api/v1/metrics
```

#### 3.3.2 WebSocket Endpoints

```
WS /ws/research/{id}/progress        # Real-time progress updates
WS /ws/research/{id}/collaboration   # Live collaboration
WS /ws/notifications                 # User notifications
```

#### 3.3.3 Data Exchange Formats

**Research Submission Request:**
```json
{
  "title": "AI-Powered Personal Stylist App",
  "description": "An app that uses AI to provide personalized fashion recommendations...",
  "target_locations": ["USA", "UK"],
  "industry": "SaaS",
  "implementation_intent": "start_business",
  "budget_range": "50000-100000",
  "timeline_goal": "6_months",
  "constraints": ["No technical background", "Limited to $50K"],
  "attachments": ["attachment_id_1", "attachment_id_2"]  // Attachment IDs from presigned upload
}
```

**Sub-Task Assignment (Internal):**
```json
{
  "task_id": "ST-001",
  "task_name": "Competitive Landscape Analysis",
  "assigned_agent": "market_intelligence_ai",
  "context": {
    "idea_summary": "...",
    "industry": "SaaS",
    "locations": ["USA", "UK"]
  },
  "deliverable_format": "structured_json",
  "success_criteria": [
    "Identify 5+ direct competitors",
    "SWOT analysis completed",
    "Market gap identified"
  ]
}
```

**Agent Response (Internal):**
```json
{
  "task_id": "ST-001",
  "agent": "market_intelligence_ai",
  "status": "completed",
  "execution_time_ms": 45000,
  "data": {
    "direct_competitors": [...],
    "indirect_competitors": [...],
    "market_gap": "...",
    "swot_analysis": {...}
  },
  "markdown_report": "# Competitive Landscape Analysis\n\n..."
}
```

**MRP Download Response:**
```json
{
  "research_id": "res_abc123",
  "version": "1.2",
  "download_url": "https://s3.amazonaws.com/researchx-prod/mrp/res_abc123/v1.2/master.pdf",
  "expires_at": "2025-11-09T12:00:00Z",
  "metadata": {
    "generated_at": "2024-01-15T10:30:00Z",
    "page_count": 45,
    "sections": 9,
    "file_size_bytes": 2048576,
    "benchmark_scores": {
      "market_viability": 8.5,
      "implementation_difficulty": 6.2,
      "competitive_advantage": 7.8,
      "financial_feasibility": 7.5,
      "overall_success_probability": 7.5
    }
  }
}
```

### 3.4 External Interfaces

| Interface | Type | Purpose | Data Format |
|-----------|------|---------|-------------|
| OpenAI API | REST | LLM inference | JSON |
| Anthropic API | REST | LLM inference | JSON |
| Perplexity AI | REST | Web search with AI | JSON |
| Stripe API | REST | Payment processing | JSON |
| SendGrid API | REST | Email delivery | JSON |
| Twilio API | REST | SMS notifications | JSON |
| USPTO API | REST | Patent searches | XML/JSON |
| News API | REST | Market news | JSON |
| Google OAuth | OAuth 2.0 | Authentication | Token |
| GitHub OAuth | OAuth 2.0 | Authentication | Token |
| Notion API | REST | Project export | JSON |
| Asana API | REST | Project export | JSON |

---

## IV. DATA AND STORAGE DESIGN

### 4.1 Database Schema

#### 4.1.1 PostgreSQL (Primary Relational Database)

**Users Table**
```sql
CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email VARCHAR(255) UNIQUE NOT NULL,
  password_hash VARCHAR(255),
  first_name VARCHAR(100),
  last_name VARCHAR(100),
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW(),
  last_login TIMESTAMP,
  email_verified BOOLEAN DEFAULT FALSE,
  status VARCHAR(20) DEFAULT 'active'
  -- Status transitions:
  -- 'active' → 'suspended' (admin only, blocks login)
  -- 'suspended' → 'active' (admin only)
  -- 'active' → 'deleted' (user via DELETE /users/me, or admin)
  -- 'deleted' is terminal (hard-delete after 30 days)
);

CREATE INDEX idx_users_email ON users(email);
-- OAuth info is stored in oauth_accounts table (see below)
```

**Auth Tokens (MVP)**
```sql
-- Refresh tokens are stored server-side to enable rotation + revoke.
CREATE TABLE refresh_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  token_hash VARCHAR(255) NOT NULL,
  family_id UUID NOT NULL, -- groups rotated tokens
  revoked_at TIMESTAMP,
  expires_at TIMESTAMP NOT NULL,
  created_at TIMESTAMP DEFAULT NOW(),
  last_used_at TIMESTAMP,
  user_agent TEXT,
  ip_address INET
);
CREATE INDEX idx_refresh_tokens_user ON refresh_tokens(user_id);
CREATE INDEX idx_refresh_tokens_family ON refresh_tokens(family_id);
CREATE UNIQUE INDEX ux_refresh_token_hash ON refresh_tokens(token_hash);

CREATE TABLE email_verification_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  token_hash VARCHAR(255) NOT NULL,
  expires_at TIMESTAMP NOT NULL,
  created_at TIMESTAMP DEFAULT NOW(),
  used_at TIMESTAMP
);
CREATE UNIQUE INDEX ux_email_verification_token_hash ON email_verification_tokens(token_hash);

CREATE TABLE password_reset_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  token_hash VARCHAR(255) NOT NULL,
  expires_at TIMESTAMP NOT NULL,
  created_at TIMESTAMP DEFAULT NOW(),
  used_at TIMESTAMP
);
CREATE UNIQUE INDEX ux_password_reset_token_hash ON password_reset_tokens(token_hash);
```

**OAuth Accounts (MVP)**
```sql
-- Canonical OAuth storage. Users can have multiple OAuth accounts linked.
CREATE TABLE oauth_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  provider VARCHAR(50) NOT NULL, -- google, github
  provider_account_id VARCHAR(255) NOT NULL,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW(),
  UNIQUE(provider, provider_account_id)
);
CREATE INDEX idx_oauth_accounts_user ON oauth_accounts(user_id);
```

**Subscriptions Table**
```sql
CREATE TABLE subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  tier VARCHAR(50) NOT NULL, -- free, basic, premium, enterprise, agency
  status VARCHAR(20) NOT NULL, -- active, cancelled, past_due, trial
  stripe_customer_id VARCHAR(255),
  stripe_subscription_id VARCHAR(255),
  current_period_start TIMESTAMP,
  current_period_end TIMESTAMP,
  cancel_at_period_end BOOLEAN DEFAULT FALSE,
  trial_end TIMESTAMP,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_subscriptions_user ON subscriptions(user_id);
CREATE INDEX idx_subscriptions_stripe ON subscriptions(stripe_subscription_id);
```

**Research_Projects Table**
```sql
CREATE TABLE research_projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID REFERENCES users(id) ON DELETE CASCADE,
  title VARCHAR(500) NOT NULL,
  description TEXT NOT NULL,
  industry VARCHAR(100),
  target_locations TEXT[], -- Array of locations
  implementation_intent VARCHAR(50),
  budget_range VARCHAR(50),
  timeline_goal VARCHAR(50),
  constraints TEXT[],
  status VARCHAR(50) NOT NULL, -- submitted, queued, processing, refining, completed, failed
  version INTEGER DEFAULT 1,
  parent_version_id UUID REFERENCES research_projects(id),
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW(),
  completed_at TIMESTAMP
  -- Report artifacts are stored in `report_versions` + `attachments` tables
);

CREATE INDEX idx_research_owner ON research_projects(owner_id);
CREATE INDEX idx_research_status ON research_projects(status);
CREATE INDEX idx_research_created ON research_projects(created_at);
```

**Research_Tasks Table** (Sub-tasks for orchestration)
```sql
CREATE TABLE research_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  research_project_id UUID REFERENCES research_projects(id) ON DELETE CASCADE,
  task_id VARCHAR(50) NOT NULL, -- ST-001, ST-002, etc.
  task_name VARCHAR(255) NOT NULL,
  assigned_agent VARCHAR(100) NOT NULL,
  status VARCHAR(50) NOT NULL, -- pending, processing, completed, failed
  started_at TIMESTAMP,
  completed_at TIMESTAMP,
  execution_time_ms INTEGER,
  result_data JSONB,
  markdown_report TEXT,
  error_message TEXT,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_tasks_project ON research_tasks(research_project_id);
CREATE INDEX idx_tasks_status ON research_tasks(status);
```

**Benchmark_Scores Table**
```sql
CREATE TABLE benchmark_scores (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  research_project_id UUID REFERENCES research_projects(id) ON DELETE CASCADE,
  market_viability DECIMAL(3,1) CHECK (market_viability >= 1 AND market_viability <= 10),
  implementation_difficulty DECIMAL(3,1) CHECK (implementation_difficulty >= 1 AND implementation_difficulty <= 10),
  competitive_advantage DECIMAL(3,1) CHECK (competitive_advantage >= 1 AND competitive_advantage <= 10),
  financial_feasibility DECIMAL(3,1) CHECK (financial_feasibility >= 1 AND financial_feasibility <= 10),
  overall_success_probability DECIMAL(3,1) CHECK (overall_success_probability >= 1 AND overall_success_probability <= 10),
  reasoning JSONB,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_benchmark_project ON benchmark_scores(research_project_id);
```

**Attachments (MVP)**
```sql
-- Metadata for uploads and generated artifacts (actual bytes in S3).
CREATE TABLE attachments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  research_project_id UUID REFERENCES research_projects(id) ON DELETE CASCADE,
  uploaded_by UUID REFERENCES users(id) ON DELETE SET NULL,
  kind VARCHAR(50) NOT NULL, -- user_upload, generated_report, export
  file_name VARCHAR(500) NOT NULL,
  content_type VARCHAR(200),
  size_bytes BIGINT,
  checksum_sha256 VARCHAR(64),
  s3_key TEXT NOT NULL,
  created_at TIMESTAMP DEFAULT NOW()
);
CREATE INDEX idx_attachments_project ON attachments(research_project_id);
```

**Report Versions (MVP)**
```sql
-- Canonical report version history (PDF and other exports are attachments).
CREATE TABLE report_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  research_project_id UUID REFERENCES research_projects(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL,
  status VARCHAR(20) NOT NULL, -- generating, ready, failed
  created_at TIMESTAMP DEFAULT NOW(),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  parent_report_version_id UUID REFERENCES report_versions(id),
  notes TEXT,
  mrp_pdf_attachment_id UUID REFERENCES attachments(id),
  page_count INTEGER,
  file_size_bytes BIGINT,
  UNIQUE(research_project_id, version_number)
);
CREATE INDEX idx_report_versions_project ON report_versions(research_project_id);
```

**Team_Members Table** (Collaboration)
```sql
-- team_members rows are created ONLY after invite is accepted.
-- Pending state lives in project_invites table.
CREATE TABLE team_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  research_project_id UUID REFERENCES research_projects(id) ON DELETE CASCADE,
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  role VARCHAR(50) NOT NULL, -- owner, editor, viewer, commenter
  invited_by UUID REFERENCES users(id),
  joined_at TIMESTAMP DEFAULT NOW(),
  status VARCHAR(20) DEFAULT 'active', -- active, removed
  UNIQUE(research_project_id, user_id)
);

CREATE INDEX idx_team_project ON team_members(research_project_id);
CREATE INDEX idx_team_user ON team_members(user_id);
```

**Project_Invites Table** (Collaboration)
```sql
CREATE TABLE project_invites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  research_project_id UUID REFERENCES research_projects(id) ON DELETE CASCADE,
  email VARCHAR(255) NOT NULL,
  role VARCHAR(50) NOT NULL, -- owner is not allowed via invite in MVP
  invited_by UUID REFERENCES users(id) ON DELETE SET NULL,
  token_hash VARCHAR(255) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending', -- pending, accepted, revoked, expired
  expires_at TIMESTAMP NOT NULL,
  created_at TIMESTAMP DEFAULT NOW(),
  accepted_at TIMESTAMP
);
CREATE INDEX idx_project_invites_project ON project_invites(research_project_id);
CREATE INDEX idx_project_invites_email ON project_invites(email);
CREATE UNIQUE INDEX ux_project_invites_token_hash ON project_invites(token_hash);
```

**Comments Table**
```sql
CREATE TABLE comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  research_project_id UUID REFERENCES research_projects(id) ON DELETE CASCADE,
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  parent_comment_id UUID REFERENCES comments(id) ON DELETE CASCADE,
  section_name VARCHAR(255), -- Which MRP section
  content TEXT NOT NULL,
  is_resolved BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW(),
  deleted_at TIMESTAMP
);

CREATE INDEX idx_comments_project ON comments(research_project_id);
CREATE INDEX idx_comments_parent ON comments(parent_comment_id);
```

**Activity_Log Table**
```sql
CREATE TABLE activity_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  research_project_id UUID REFERENCES research_projects(id) ON DELETE CASCADE,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action VARCHAR(100) NOT NULL, -- created, refined, commented, invited, etc.
  details JSONB,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_activity_project ON activity_log(research_project_id);
CREATE INDEX idx_activity_created ON activity_log(created_at);
```

**Monitoring_Alerts Table**
```sql
CREATE TABLE monitoring_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  research_project_id UUID REFERENCES research_projects(id) ON DELETE CASCADE,
  alert_type VARCHAR(100) NOT NULL, -- competitor_funding, regulatory_change, price_change, etc.
  title VARCHAR(500) NOT NULL,
  description TEXT,
  source_url TEXT,
  severity VARCHAR(20) DEFAULT 'medium', -- low, medium, high, critical
  is_read BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_alerts_project ON monitoring_alerts(research_project_id);
CREATE INDEX idx_alerts_unread ON monitoring_alerts(research_project_id, is_read);
```

**Chat_Messages Table** (AI Assistant)
```sql
CREATE TABLE chat_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  research_project_id UUID REFERENCES research_projects(id) ON DELETE CASCADE,
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  role VARCHAR(20) NOT NULL, -- user, assistant
  content TEXT NOT NULL,
  tokens_used INTEGER,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_chat_project ON chat_messages(research_project_id);
```

**MRP_Chunks Table** (MVP)
```sql
-- Stores chunk metadata for traceability (vectors live in Pinecone).
CREATE TABLE mrp_chunks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  research_project_id UUID REFERENCES research_projects(id) ON DELETE CASCADE,
  report_version_id UUID REFERENCES report_versions(id) ON DELETE CASCADE,
  section_name VARCHAR(255) NOT NULL,
  chunk_index INTEGER NOT NULL,
  content TEXT NOT NULL,
  pinecone_vector_id VARCHAR(255) NOT NULL,
  created_at TIMESTAMP DEFAULT NOW(),
  UNIQUE(report_version_id, section_name, chunk_index)
);
CREATE INDEX idx_mrp_chunks_project ON mrp_chunks(research_project_id);
```

**Monitoring_Configs Table** (MVP)
```sql
CREATE TABLE monitoring_configs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  research_project_id UUID REFERENCES research_projects(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  -- JSON config includes: competitors list, keywords, jurisdictions, thresholds, schedules.
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW(),
  UNIQUE(research_project_id)
);
CREATE INDEX idx_monitoring_configs_project ON monitoring_configs(research_project_id);
```

**Stripe_Events Table** (MVP)
```sql
-- Stores webhook events for idempotency and debugging.
CREATE TABLE stripe_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  stripe_event_id VARCHAR(255) NOT NULL,
  type VARCHAR(255) NOT NULL,
  payload JSONB NOT NULL,
  received_at TIMESTAMP DEFAULT NOW(),
  processed_at TIMESTAMP,
  processing_error TEXT,
  UNIQUE(stripe_event_id)
);
CREATE INDEX idx_stripe_events_type ON stripe_events(type);
```

#### 4.1.2 Redis (Caching & Queue)

**Cache Keys:**
```
user:session:{user_id}              # User session data (TTL: 24h)
research:status:{research_id}       # Research job status (TTL: 7d)
research:progress:{research_id}     # Real-time progress (TTL: 24h)
api:rate_limit:{user_id}:{endpoint} # Rate limiting (TTL: 1h)
subscription:tier:{user_id}         # User tier cache (TTL: 1h)
```

**Queue Names:**
```
research:submissions       # New research submissions
research:tasks             # Per-agent task execution
research:synthesis         # Integration/synthesis step
research:refinements       # Refinement requests
pdf:generation            # PDF generation jobs
exports:generation        # DOCX/MD/HTML exports
monitoring:scrape         # Web scraping tasks
embeddings:generate       # Chunk + embed (Pinecone) for RAG
notifications:email       # Email notifications
digests:weekly            # Weekly monitoring digests
retention:cleanup         # Daily retention enforcement (delete expired projects)
```

#### 4.1.3 Pinecone (Vector Database)

**Index Structure:**
```
Index Name: researchx-mrp-embeddings
Dimensions: 1536 (OpenAI ada-002)
Metric: cosine

Metadata:
{
  "research_project_id": "uuid",
  "section_name": "string",
  "version": "integer",
  "chunk_index": "integer",
  "user_id": "uuid"
}
```

**Purpose:** RAG for AI chat assistant

#### 4.1.4 AWS S3 (File Storage)

**Bucket Structure:**
```
researchx-prod-documents/
├── mrp/{research_id}/
│   ├── v1/
│   │   ├── master.pdf
│   │   └── sections/
│   ├── v2/
│   └── ...
├── attachments/{research_id}/
│   ├── upload1.pdf
│   └── upload2.png
├── white-label-templates/
└── exports/{research_id}/
    ├── notion_export.json
    └── asana_export.json
```

#### 4.1.5 MongoDB (Analytics & Logs)

**Collections:**
- `api_logs`: API request/response logs
- `ai_usage_metrics`: LLM token usage and costs
- `user_analytics`: User behavior tracking
- `research_analytics`: Research generation metrics
- `benchmark_database`: Anonymous benchmark data

### 4.2 Data Flow Diagrams

#### 4.2.1 Research Generation Flow

```
User Submission
     ↓
[Save to PostgreSQL: research_projects (status=submitted)]
     ↓
[Push to Redis Queue: research:submissions]
     ↓
Research Worker picks up job
     ↓
[Update status=processing]
     ↓
Project Manager AI analyzes & creates tasks
     ↓
[Save to PostgreSQL: research_tasks (multiple rows)]
     ↓
For each task in parallel:
  ├─ Expert AI Agent processes
  ├─ [Update research_tasks: status=completed]
  └─ [Save result_data + markdown_report]
     ↓
Integration AI synthesizes
     ↓
[Push to Redis Queue: pdf:generation]
     ↓
PDF Worker generates document
     ↓
[Upload to S3]
     ↓
[Update research_projects: status=completed, mrp_url]
     ↓
[Calculate benchmark scores inline → PostgreSQL: benchmark_scores]
(Benchmark calculation is synchronous within synthesis step, not a separate queue)
     ↓
[Push to Redis Queue: pdf:generation]
     ↓
PDF Worker generates document
     ↓
[Upload to S3]
     ↓
[Create `attachments` row for master PDF + `report_versions` row (status=ready)]
[Update research_projects: status=completed]
     ↓
[Generate embeddings → Pinecone]
     ↓
[Send notification → Redis Queue: notifications:email]
     ↓
User receives email with download link and also can see on dashboard
```

#### 4.2.2 Collaborative Editing Flow

```
User A adds comment
     ↓
[POST /api/v1/research/{id}/comments]
     ↓
[Save to PostgreSQL: comments]
     ↓
[Log to activity_log]
     ↓
[Publish to Redis Pub/Sub: collaboration:{research_id}]
     ↓
WebSocket server receives event
     ↓
Broadcast to all connected team members
     ↓
User B's browser receives via WebSocket
     ↓
UI updates in real-time
```

### 4.3 Data Management

#### 4.3.1 Backup Strategy

**PostgreSQL:**
- Automated daily snapshots (RDS)
- Point-in-time recovery enabled (7 days)
- Weekly full backups to S3 Glacier (retained 90 days)
- Multi-AZ deployment for HA

**S3:**
- Versioning enabled
- Cross-region replication (us-east-1 → eu-west-1)
- Lifecycle policy: Archive to Glacier after 90 days

**Redis:**
- ElastiCache automatic backups (daily)
- Multi-AZ with automatic failover

**MongoDB:**
- Phase 2+ only (not used in MVP)
- MVP uses PostgreSQL + CloudWatch Logs for analytics

#### 4.3.2 Data Retention Policy

| Data Type | Retention Period | Storage |
|-----------|------------------|---------|
| User accounts | Indefinite (until deleted) | PostgreSQL |
| Research projects (Free tier) | 7 days | PostgreSQL + S3 |
| Research projects (Basic) | 6 months | PostgreSQL + S3 |
| Research projects (Premium+) | 2 years | PostgreSQL + S3 |
| Activity logs | 1 year | PostgreSQL |
| API logs | 90 days | CloudWatch Logs (optional export to OpenSearch) |
| Chat history | Same as research project | PostgreSQL |
| Monitoring alerts | 1 year | PostgreSQL |

#### 4.3.3 Data Migration

**Version Control:**
- Liquibase for database schema migrations
- Semantic versioning for API changes
- Blue-green deployment for zero-downtime updates

**Migration Scripts:**
```sql
-- Example migration: Add monitoring preferences
-- liquibase formatted sql
-- changeset researchx:1.2.0

CREATE TABLE monitoring_preferences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  research_project_id UUID REFERENCES research_projects(id) ON DELETE CASCADE,
  enabled BOOLEAN DEFAULT FALSE,
  frequency VARCHAR(20) DEFAULT 'weekly',
  alert_channels TEXT[] DEFAULT ARRAY['email'],
  competitor_tracking BOOLEAN DEFAULT TRUE,
  regulatory_tracking BOOLEAN DEFAULT TRUE,
  market_trends BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

-- rollback DROP TABLE monitoring_preferences;
```

#### 4.3.4 Data Validation

**Input Validation:**
- Zod schemas for API requests
- SQL injection prevention (parameterized queries)
- XSS prevention (input sanitization)
- File upload validation (type, size, malware scanning)

**Data Integrity:**
- Foreign key constraints
- Check constraints on scores (1-10 range)
- Unique constraints on email, project membership
- Transaction management for multi-step operations

---

## V. TECHNOLOGY & IMPLEMENTATION STRATEGY

### 5.1 Technology Stack

#### 5.1.1 Frontend

| Component | Technology | Justification |
|-----------|------------|---------------|
| Framework | **React 18** with TypeScript | Industry standard, rich ecosystem, excellent TypeScript support |
| State Management | **Zustand** | Lightweight, less boilerplate than Redux, perfect for mid-sized apps |
| Routing | **React Router v6** | De facto standard for React SPAs |
| UI Components | **Shadcn/ui** + **Tailwind CSS** | Modern, accessible, customizable components |
| Forms | **React Hook Form** + **Zod** | Performance, type-safe validation |
| Data Fetching | **TanStack Query (React Query)** | Caching, refetching, optimistic updates |
| Real-time | **Socket.io Client** | Reliable WebSocket with fallbacks |
| Charts | **Recharts** | React-native charting, good for dashboards |
| PDF Viewer | **react-pdf** | In-browser PDF preview |
| Rich Text | **Lexical** (Facebook) | Modern, extensible rich text editor for comments |
| Build Tool | **Vite** | Fast HMR, optimized production builds |

#### 5.1.2 Backend

| Component | Technology | Justification |
|-----------|------------|---------------|
| Runtime | **Node.js 20 LTS** | Async I/O perfect for AI workflows, JavaScript everywhere |
| Framework | **NestJS** | TypeScript-native, modular architecture, excellent for microservices |
| API Documentation | **Swagger (OpenAPI 3.0)** | Auto-generated from NestJS decorators |
| Validation | **class-validator + class-transformer** | Type-safe DTO validation |
| ORM | **Prisma** | Type-safe, great DX, excellent migrations |
| Authentication | **Passport.js** + **JWT** | Flexible strategies, battle-tested |
| Job Queue | **BullMQ** | Redis-based, reliable, supports priorities |
| WebSocket | **Socket.io** | Reliable, auto-reconnect, room support |
| Email Templates | **Handlebars** | Simple, widely used |
| PDF Generation | **Puppeteer** | Headless Chrome, perfect HTML→PDF conversion |
| File Processing | **Sharp** (images), **pdf-lib** | Fast image processing, PDF manipulation |

#### 5.1.3 AI/ML Layer

| Component | Technology | Justification |
|-----------|------------|---------------|
| Primary LLM | **OpenAI GPT-4 Turbo** | Best reasoning, JSON mode, function calling |
| Secondary LLM | **Anthropic Claude 3 Opus** | Fallback, longer context, good analysis |
| Web Search | **Perplexity API** | AI-powered search with citations |
| Embeddings | **OpenAI text-embedding-3-small** | Cost-effective, 1536 dimensions |
| Vector DB | **Pinecone** | Managed, scalable, excellent SDK |
| Prompt Management | **LangChain** | Agent orchestration, prompt templates, chains |
| Token Tracking | **Helicone** | LLM observability, cost tracking |

#### 5.1.4 Infrastructure

| Component | Technology | Justification |
|-----------|------------|---------------|
| Cloud Provider | **AWS** | Industry standard, extensive services |
| Compute | **ECS Fargate** | Serverless containers, auto-scaling |
| Database | **RDS PostgreSQL 15** | Managed, automated backups, read replicas |
| Cache/Queue | **ElastiCache Redis** | Managed, high availability |
| Object Storage | **S3** | Durable, scalable, cheap |
| CDN | **CloudFront** | Global edge locations, S3 integration |
| API Gateway | **AWS API Gateway** | Rate limiting, authentication, logging |
| Monitoring | **Datadog** | Unified observability, APM, logs |
| Error Tracking | **Sentry** | Error aggregation, source maps |
| Logging | **CloudWatch + Elasticsearch** | Centralized logging, full-text search |
| Secrets | **AWS Secrets Manager** | Automatic rotation, encryption |

#### 5.1.5 DevOps

| Component | Technology | Justification |
|-----------|------------|---------------|
| Version Control | **GitHub** | Industry standard, excellent CI/CD integration |
| CI/CD | **GitHub Actions** | Native integration, matrix builds |
| IaC | **Terraform** | Cloud-agnostic, declarative, state management |
| Container Registry | **AWS ECR** | Private, integrated with ECS |
| Testing | **Jest + Supertest** (backend), **Vitest + Testing Library** (frontend) | Fast, TypeScript support |
| E2E Testing | **Playwright** | Multi-browser, reliable, excellent DX |
| Load Testing | **k6** | Modern, scriptable, Grafana integration |
| Code Quality | **ESLint + Prettier** | Consistent code style |
| Type Checking | **TypeScript 5.x** | End-to-end type safety |

### 5.2 Alternatives Considered

#### 5.2.1 Frontend Framework Alternatives

| Option | Pros | Cons | Decision |
|--------|------|------|----------|
| **Next.js** | SSR, excellent DX, API routes | Overkill for SPA, server complexity | ❌ Not needed |
| **Vue 3** | Simpler learning curve, Composition API | Smaller ecosystem than React | ❌ Team expertise |
| **Svelte** | Fastest, smallest bundle | Smaller ecosystem, fewer libraries | ❌ Risk for hiring |

**Decision:** React 18 - Team expertise, largest ecosystem, excellent tooling.

#### 5.2.2 Backend Framework Alternatives

| Option | Pros | Cons | Decision |
|--------|------|------|----------|
| **Express.js** | Lightweight, flexible | No structure, manual setup | ❌ Too barebones |
| **Fastify** | Faster than Express, schema validation | Less adoption than NestJS | ❌ Smaller community |
| **Go (Fiber/Gin)** | Performance, compiled | Different language, longer dev time | ❌ Team expertise |
| **Python (FastAPI)** | Great for AI, async support | Performance concerns at scale | ❌ Node.js better for I/O |

**Decision:** NestJS - Best structure, TypeScript-native, perfect for complex backend.

#### 5.2.3 Database Alternatives

| Option | Pros | Cons | Decision |
|--------|------|------|----------|
| **MySQL** | Mature, widely used | Less advanced JSON support | ❌ JSONB is critical |
| **MongoDB** | Flexible schema, good for rapid dev | No ACID for complex queries | ❌ Need relational |
| **DynamoDB** | Serverless, scalable | Complex queries hard, vendor lock-in | ❌ Flexibility needed |

**Decision:** PostgreSQL - JSONB support, ACID compliance, excellent for hybrid workloads.

#### 5.2.4 LLM Provider Alternatives

| Option | Pros | Cons | Decision |
|--------|------|------|----------|
| **OpenAI Only** | Best quality, JSON mode | Vendor lock-in, potential downtime | ❌ Need fallback |
| **Open-Source (Llama 2)** | Cost control, privacy | Self-hosting complexity, lower quality | ❌ Quality priority |
| **Azure OpenAI** | Enterprise SLA, compliance | Higher cost, same models as OpenAI | ⚠️ Consider for Enterprise |

**Decision:** OpenAI + Anthropic - Multi-provider resilience, best quality.

### 5.3 CI/CD Pipeline

#### 5.3.1 Pipeline Stages

```yaml
# .github/workflows/main.yml

name: CI/CD Pipeline

on:
  push:
    branches: [main, develop]
  pull_request:
    branches: [main, develop]

jobs:
  lint-and-typecheck:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v3
      - uses: actions/setup-node@v3
        with:
          node-version: '20'
      - run: npm ci
      - run: npm run lint
      - run: npm run type-check
  
  test-backend:
    runs-on: ubuntu-latest
    services:
      postgres:
        image: postgres:15
        env:
          POSTGRES_PASSWORD: test
      redis:
        image: redis:7
    steps:
      - uses: actions/checkout@v3
      - uses: actions/setup-node@v3
      - run: npm ci
      - run: npm run test:backend
      - run: npm run test:integration
  
  test-frontend:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v3
      - uses: actions/setup-node@v3
      - run: npm ci
      - run: npm run test:frontend
  
  e2e-tests:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v3
      - uses: actions/setup-node@v3
      - uses: microsoft/playwright-github-action@v1
      - run: npm ci
      - run: npm run test:e2e
  
  build-and-push:
    needs: [lint-and-typecheck, test-backend, test-frontend, e2e-tests]
    if: github.ref == 'refs/heads/main'
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v3
      - name: Configure AWS credentials
        uses: aws-actions/configure-aws-credentials@v2
        with:
          aws-access-key-id: ${{ secrets.AWS_ACCESS_KEY_ID }}
          aws-secret-access-key: ${{ secrets.AWS_SECRET_ACCESS_KEY }}
          aws-region: us-east-1
      - name: Login to ECR
        run: aws ecr get-login-password | docker login --username AWS --password-stdin $ECR_REGISTRY
      - name: Build and push Docker image
        run: |
          docker build -t researchx-backend:$GITHUB_SHA .
          docker tag researchx-backend:$GITHUB_SHA $ECR_REGISTRY/researchx-backend:latest
          docker push $ECR_REGISTRY/researchx-backend:$GITHUB_SHA
          docker push $ECR_REGISTRY/researchx-backend:latest
  
  deploy-staging:
    needs: [build-and-push]
    if: github.ref == 'refs/heads/develop'
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v3
      - name: Configure AWS credentials
        uses: aws-actions/configure-aws-credentials@v2
      - name: Deploy to ECS Staging
        run: |
          aws ecs update-service --cluster researchx-staging --service researchx-backend --force-new-deployment
  
  deploy-production:
    needs: [build-and-push]
    if: github.ref == 'refs/heads/main'
    runs-on: ubuntu-latest
    environment: production
    steps:
      - uses: actions/checkout@v3
      - name: Configure AWS credentials
        uses: aws-actions/configure-aws-credentials@v2
      - name: Run database migrations
        run: npm run migrate:production
      - name: Deploy to ECS Production
        run: |
          aws ecs update-service --cluster researchx-prod --service researchx-backend --force-new-deployment
      - name: Run smoke tests
        run: npm run test:smoke
```

#### 5.3.2 Deployment Strategy

**Blue-Green Deployment:**
- Two identical production environments (blue and green)
- New version deployed to inactive environment
- Smoke tests verify deployment
- Route traffic via load balancer
- Rollback by switching traffic back

**Canary Releases:**
- 10% traffic to new version initially
- Monitor error rates and performance
- Gradual ramp-up: 10% → 50% → 100%
- Automatic rollback if error rate > 1%

### 5.4 Environment Setup

#### 5.4.1 Development Environment

**Local Development Stack:**
- Docker Compose for local services
- PostgreSQL, Redis, MongoDB containers
- Mock external APIs (OpenAI, Stripe) using Mirage/OpenAPI mocks
- Hot reload for frontend and backend
- Seed database with test data

**Setup Scripts:**
```bash
# Initialize development environment
npm run dev:setup        # Install deps, start Docker services
npm run db:migrate       # Run migrations
npm run db:seed          # Seed test data
npm run dev              # Start all services
```

#### 5.4.2 Staging Environment

**Purpose:** Production-like testing environment
- Same infrastructure as production (smaller scale)
- Real external API connections (sandbox/test mode)
- Automated integration tests run nightly
- Performance testing environment

#### 5.4.3 Production Environment

**Infrastructure:**
- Multi-AZ deployment (3 availability zones)
- Auto-scaling groups for ECS tasks
- Load balancers (Application Load Balancer)
- Database read replicas (2 replicas)
- CDN for static assets
- WAF (Web Application Firewall) protection

**Monitoring & Alerts:**
- Datadog dashboards
- PagerDuty for critical alerts
- On-call rotation schedule

---

## VI. SECURITY, PRIVACY & COMPLIANCE

### 6.1 Authentication & Authorization

#### 6.1.1 Authentication Methods

**Password-Based Authentication:**
- Bcrypt hashing (cost factor: 12)
- Minimum password requirements:
  - 12+ characters
  - Mix of uppercase, lowercase, numbers, symbols
  - Password strength meter in UI
- Rate limiting: 5 attempts per 15 minutes
- Account lockout after 10 failed attempts (1 hour)

**OAuth 2.0 Providers:**
- Google OAuth (social login)
- GitHub OAuth (developer-friendly)
- OAuth account information stored in `oauth_accounts` table
- Users can have multiple OAuth accounts linked
- Refresh token rotation on use (same as password-based auth)

**JWT Implementation:**
```typescript
// Token Structure
{
  "sub": "user_uuid",
  "email": "user@example.com",
  "tier": "premium",
  "iat": 1699000000,
  "exp": 1699003600,  // 1 hour
  "refresh_token_id": "uuid"
}
```

**Token Security:**
- Access token: 1 hour expiry
- Refresh token: 30 days expiry, stored in httpOnly cookie
- Token rotation on refresh (refresh tokens stored as hashes in `refresh_tokens` table)
- Refresh token family rotation: On refresh, revoke old token and issue new one in same family
- If revoked token is presented again, revoke entire family (sign-out everywhere)
- Blacklist revoked tokens in Redis (for access tokens)

#### 6.1.2 Authorization (RBAC)

**Role Definitions:**

| Role | Permissions |
|------|-------------|
| **Owner** | Full control: read, write, delete, invite, manage billing |
| **Editor** | Read, write, invite (viewer/commenter only), request refinements |
| **Viewer** | Read-only: view report, download PDF |
| **Commenter** | Read + add comments, no edits |

**Permission Checks:**
- Middleware validates permissions on every request
- Project-level and section-level permissions
- Audit log for permission changes

### 6.2 Data Protection

#### 6.2.1 Encryption

**At Rest:**
- PostgreSQL: AES-256 encryption (RDS encryption)
- S3: Server-side encryption (SSE-S3) with AES-256
- EBS volumes: Encrypted at rest
- Secrets Manager: AES-256 encryption

**In Transit:**
- TLS 1.3 for all API endpoints
- HTTPS only (HSTS enabled)
- Certificate pinning for mobile apps (future)
- API keys encrypted in database

#### 6.2.2 Data Sanitization

**Input Validation:**
- Zod schemas validate all API inputs
- SQL injection prevention via parameterized queries (Prisma)
- XSS prevention via DOMPurify for user-generated content
- File upload validation:
  - Type checking (MIME type + extension)
  - Size limits (max 10MB per file)
  - Virus scanning via ClamAV
  - Sandboxed processing

**Output Encoding:**
- HTML encoding for all user-generated content
- JSON encoding for API responses
- Content Security Policy (CSP) headers

### 6.3 Compliance

#### 6.3.1 GDPR Compliance

**Data Subject Rights:**
- **Right to Access:** Users can export all their data via API
- **Right to Erasure:** Account deletion removes all personal data (30-day retention for audit)
- **Right to Portability:** JSON export of all research projects
- **Right to Rectification:** Users can update their information
- **Data Processing Consent:** Explicit consent checkbox on registration

**Data Processing:**
- Data minimization: Only collect necessary data
- Purpose limitation: Use data only for stated purposes
- Storage limitation: Automatic deletion per retention policy
- Privacy by design: Built into architecture

**Data Protection Officer (DPO):**
- Appointed for EU operations
- Contact: dpo@researchx.com

#### 6.3.2 SOC 2 Type II

**Target Timeline:** Within 12 months of launch

**Control Categories:**
1. **CC1 - Control Environment:** Security policies, code of conduct
2. **CC2 - Communication:** Security training, incident reporting
3. **CC3 - Risk Assessment:** Quarterly risk reviews
4. **CC6 - Logical Access:** Role-based access, MFA, audit logs
5. **CC7 - System Operations:** Change management, monitoring
6. **CC8 - Change Management:** Version control, testing procedures

#### 6.3.3 Additional Compliance

**HIPAA (Future):**
- Not required for MVP (no PHI collected)
- Consider for healthcare industry expansion

**PCI-DSS:**
- Not applicable (Stripe handles payment card data)

### 6.4 Threat Modeling

#### 6.4.1 Threat Categories

| Threat | Likelihood | Impact | Mitigation |
|--------|------------|--------|------------|
| **SQL Injection** | Low | Critical | Parameterized queries, Prisma ORM |
| **XSS Attacks** | Medium | High | Input sanitization, CSP headers |
| **CSRF Attacks** | Medium | Medium | CSRF tokens, SameSite cookies |
| **Brute Force** | High | Medium | Rate limiting, account lockout |
| **DDoS** | Medium | High | CloudFlare/WAF, auto-scaling |
| **API Key Leakage** | Medium | Critical | Secrets Manager, key rotation |
| **Data Breach** | Low | Critical | Encryption, access controls, monitoring |
| **Insider Threat** | Low | High | Audit logs, least privilege, regular reviews |
| **LLM Prompt Injection** | Medium | Medium | Input validation, output sanitization |
| **Man-in-the-Middle** | Low | Critical | TLS 1.3, certificate pinning |

#### 6.4.2 Security Monitoring

**Tools:**
- **AWS GuardDuty:** Threat detection
- **Datadog Security:** Anomaly detection
- **Sentry:** Error tracking with security context
- **Vault:** Secrets management

**Alert Thresholds:**
- Failed login attempts: > 10 in 5 minutes
- Unusual API usage: 3x baseline
- Database access anomalies: Alert immediately
- Unauthorized file access: Alert immediately

---

## VII. PERFORMANCE AND SCALABILITY

### 7.1 Performance Metrics

#### 7.1.1 Target Metrics

| Metric | Target | Measurement Method |
|--------|--------|-------------------|
| **API Response Time (p95)** | < 500ms | Datadog APM |
| **PDF Generation Time** | < 5 minutes | Internal metrics |
| **Dashboard Load Time** | < 2 seconds | Lighthouse |
| **Time to Interactive (TTI)** | < 3 seconds | Web Vitals |
| **Database Query Time (p95)** | < 100ms | PostgreSQL logs |
| **Cache Hit Rate** | > 80% | Redis metrics |
| **WebSocket Latency** | < 100ms | Internal measurement |

#### 7.1.2 Performance Testing

**Load Testing with k6:**
```javascript
// Example k6 script
import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  stages: [
    { duration: '2m', target: 100 },  // Ramp up
    { duration: '5m', target: 100 },  // Stay at 100 users
    { duration: '2m', target: 200 },  // Ramp up to 200
    { duration: '5m', target: 200 },  // Stay at 200
    { duration: '2m', target: 0 },    // Ramp down
  ],
};

export default function () {
  const res = http.get('https://api.researchx.com/api/v1/research/list');
  check(res, { 'status was 200': (r) => r.status == 200 });
  sleep(1);
}
```

**Stress Testing:**
- Test beyond expected capacity (500% load)
- Identify breaking points
- Measure degradation behavior

### 7.2 Scalability Strategy

#### 7.2.1 Horizontal Scaling

**Application Layer:**
- ECS Fargate auto-scaling:
  - CPU utilization > 70%: Scale up
  - CPU utilization < 30%: Scale down
  - Min: 2 tasks, Max: 50 tasks
- Load balancer distributes traffic evenly

**Database Layer:**
- Read replicas (2 replicas initially)
- Connection pooling (max 100 connections per instance)
- Query optimization and indexing
- Partitioning for large tables (future)

**Cache Layer:**
- Redis Cluster mode (sharding)
- Cache warming for frequently accessed data
- Cache invalidation strategies

#### 7.2.2 Vertical Scaling

**Database:**
- Start: db.r6g.large (2 vCPU, 16GB RAM)
- Scale to: db.r6g.4xlarge (16 vCPU, 128GB RAM) as needed

**Application:**
- ECS tasks: Start at 0.5 vCPU, 1GB RAM
- Scale to 4 vCPU, 16GB RAM for heavy workloads

#### 7.2.3 Caching Strategy

**Cache Layers:**
1. **Browser Cache:** Static assets (1 year), API responses (5 min)
2. **CDN (CloudFront):** Static assets, PDF downloads
3. **Application Cache (Redis):**
   - User sessions: 24 hours
   - Research status: 1 hour
   - Subscription tier: 1 hour
   - Rate limiting counters: 1 hour

**Cache Invalidation:**
- Time-based (TTL)
- Event-based (on data updates)
- Manual invalidation API for admin

#### 7.2.4 Queue-Based Processing

**Research Generation:**
- Queue capacity: 1000 jobs
- Priority queue for Premium/Enterprise users
- Dead letter queue for failed jobs (manual review)
- Worker pool: Auto-scale 2-20 workers

**PDF Generation:**
- Separate queue with lower priority
- Batch processing for efficiency

---

## VIII. RELIABILITY AND MAINTAINABILITY

### 8.1 Fault Tolerance

#### 8.1.1 Redundancy

**Database:**
- Multi-AZ deployment (automatic failover < 60 seconds)
- Automated daily backups
- Point-in-time recovery (7 days)

**Application:**
- Multiple ECS tasks across AZs
- Stateless design (no session affinity required)
- Health checks every 30 seconds

**External Services:**
- LLM provider fallback (OpenAI → Claude)
- Email fallback (SendGrid → AWS SES)
- Multiple API keys per provider

#### 8.1.2 Failure Recovery

**Research Generation Failures:**
- Automatic retry (2-3 attempts with exponential backoff, queue-specific)
- Partial failure handling (complete available sections)
- User notification on failure
- Manual retry option
- Dead letter queue for failed jobs (manual review)

**Database Failover:**
- Automatic failover to replica
- Connection retry logic in application
- No data loss (synchronous replication)

**Service Degradation:**
- Graceful degradation for non-critical features
- Circuit breakers for external APIs
- Fallback to cached data when possible

### 8.2 Logging & Monitoring

#### 8.2.1 Logging Strategy

**Log Levels:**
- **ERROR:** Exceptions, failures, security events
- **WARN:** Deprecations, slow queries, rate limiting
- **INFO:** Request/response, business events, state changes
- **DEBUG:** Detailed execution flow (dev/staging only)

**Log Aggregation:**
- **Application Logs:** CloudWatch Logs (optional export → OpenSearch for advanced querying)
- **Access Logs:** ALB logs → S3 → Athena queries
- **Security Logs:** GuardDuty, CloudTrail

**Structured Logging:**
```typescript
logger.info('Research submitted', {
  research_id: 'res_123',
  user_id: 'user_456',
  duration_ms: 234,
  agent_count: 7
});
```

#### 8.2.2 Monitoring & Alerting

**Key Metrics:**
- **Application:** Request rate, error rate, latency (p50, p95, p99)
- **Database:** Connection count, query duration, replication lag
- **Infrastructure:** CPU, memory, disk, network
- **Business:** Research completions, user signups, revenue

**Dashboards:**
- **Operational Dashboard:** System health, error rates
- **Business Dashboard:** User metrics, revenue, growth
- **Security Dashboard:** Failed logins, anomalies

**Alerting:**
- **Critical:** PagerDuty (on-call rotation)
  - Error rate > 1%
  - Database unavailable
  - API unavailable
  
- **High:** Slack + Email
  - Error rate > 0.5%
  - High latency (p95 > 1s)
  - Disk usage > 80%
  
- **Medium:** Slack only
  - Warning logs
  - Cache hit rate < 70%

### 8.3 Maintainability

#### 8.3.1 Code Quality

**Standards:**
- TypeScript strict mode
- ESLint + Prettier (enforced in CI)
- 80%+ code coverage requirement
- SonarQube code quality gates

**Documentation:**
- Inline code comments for complex logic
- README files for each service
- API documentation (OpenAPI/Swagger)
- Architecture Decision Records (ADRs)

#### 8.3.2 Modularity

**Microservices Boundaries:**
- Authentication Service
- Research Orchestration Service
- Report Generation Service
- Collaboration Service
- Monitoring Service

**Shared Libraries:**
- Common types/interfaces
- Utility functions
- Database models (Prisma schema)
- API clients

#### 8.3.3 Testing Strategy

**Unit Tests:**
- Target: 80%+ coverage
- Test business logic, utilities
- Mock external dependencies

**Integration Tests:**
- Test API endpoints
- Test database interactions
- Test service-to-service communication

**E2E Tests:**
- Critical user flows:
  - User registration → Research submission → PDF download
  - Collaboration workflow
  - Refinement workflow
- Run in staging environment

**Performance Tests:**
- Load testing before major releases
- Regression testing for performance

---

## IX. RISK MANAGEMENT

### 9.1 Technical Risks

| Risk ID | Risk Description | Probability | Impact | Mitigation Strategy | Owner |
|---------|------------------|-------------|--------|---------------------|-------|
| **TR-001** | LLM API rate limits/exhaustion | High | Critical | Multi-provider setup, request queuing, caching | Engineering Lead |
| **TR-002** | PDF generation performance degradation | Medium | High | Async processing, queue system, optimization | Backend Team |
| **TR-003** | Database performance at scale | Medium | High | Read replicas, query optimization, caching | Database Admin |
| **TR-004** | Vector DB (Pinecone) costs exceed budget | Medium | Medium | Monitor usage, optimize embeddings, consider alternatives | AI Team |
| **TR-005** | Security vulnerability in dependencies | High | Critical | Automated dependency scanning, regular updates | Security Team |
| **TR-006** | Data loss (corruption, accidental deletion) | Low | Critical | Automated backups, point-in-time recovery, audit logs | DevOps |
| **TR-007** | External API downtime (Stripe, SendGrid) | Low | High | Fallback providers, circuit breakers, cached data | Backend Team |
| **TR-008** | AI-generated content quality issues | Medium | Medium | Human review option, feedback loop, model fine-tuning | AI Team |

### 9.2 Project Risks

| Risk ID | Risk Description | Probability | Impact | Mitigation Strategy | Owner |
|---------|------------------|-------------|--------|---------------------|-------|
| **PR-001** | Development timeline delays | Medium | High | Agile methodology, buffer time, MVP scope reduction | Project Manager |
| **PR-002** | Key team member departure | Low | High | Documentation, knowledge sharing, cross-training | HR/Manager |
| **PR-003** | Budget overruns | Medium | Medium | Cost monitoring, monthly reviews, scaling decisions | CFO |
| **PR-004** | Scope creep | High | Medium | Strict change control process, MVP focus | Product Manager |
| **PR-005** | Third-party dependency changes (API changes) | Medium | Medium | Version pinning, monitoring, fallback options | Engineering Lead |

### 9.3 Business Risks

| Risk ID | Risk Description | Probability | Impact | Mitigation Strategy | Owner |
|---------|------------------|-------------|--------|---------------------|-------|
| **BR-001** | Low user adoption | Medium | Critical | Beta testing, user feedback, iterative improvements | Product Team |
| **BR-002** | Regulatory changes (AI regulations) | Low | High | Legal review, compliance monitoring, adaptability | Legal Team |
| **BR-003** | Competitor launches similar product | Medium | Medium | Unique value proposition, rapid iteration, quality focus | Product Team |
| **BR-004** | User data privacy concerns | Low | High | Transparent privacy policy, GDPR compliance, security | Legal/Product |

### 9.4 Risk Mitigation Plan

**Risk Monitoring:**
- Monthly risk review meetings
- Risk register update
- Escalation process for high-impact risks

**Contingency Plans:**
- Maintain 3-month runway buffer
- Alternative technology options identified
- Rollback procedures documented

---

## X. DEMONSTRATIONS & PROTOTYPES

### 10.1 UI/UX Mockups

**Key Screens:**

1. **Landing Page**
   - Hero section with value proposition
   - How it works (3-step process)
   - Pricing tiers comparison
   - Customer testimonials

2. **Idea Submission Form**
   - Step-by-step wizard (5 steps)
   - Progress indicator
   - Save draft functionality
   - Validation feedback

3. **Dashboard**
   - Research portfolio grid/list view
   - Filter by status, date, industry
   - Quick actions (new research, compare)
   - Activity feed

4. **Research Detail View**
   - PDF preview
   - Benchmark scores visualization
   - Section navigation
   - Refinement panel
   - Collaboration panel (comments, members)

5. **AI Chat Interface**
   - Chat history sidebar
   - Research context displayed
   - Suggested questions
   - Export chat option

**Design System:**
- Component library (Shadcn/ui)
- Design tokens (colors, typography, spacing)
- Accessibility: WCAG 2.1 AA compliance
- Responsive breakpoints: Mobile (375px), Tablet (768px), Desktop (1024px+)

### 10.2 Proof of Concept

**POC Scope (Completed):**
- ✅ Basic AI orchestration with 3 agents
- ✅ PDF generation from markdown
- ✅ Simple authentication flow
- ✅ Database schema implementation

**POC Results:**
- Validated AI orchestration approach
- PDF generation time: 2-3 minutes (within target)
- User feedback: Positive on concept

**Lessons Learned:**
- Need robust error handling for AI failures
- PDF generation requires optimization
- User onboarding needs simplification

---

## XI. PDR DOCUMENTATION & OUTPUT

### 11.1 Requirements Traceability Matrix

| Requirement ID | Requirement | Design Section | Test Case ID | Status |
|----------------|-------------|----------------|--------------|--------|
| FR-001 | User registration | Section 3.2.2 | TC-AUTH-001 | ✅ Designed |
| FR-002 | Subscription management | Section 3.2.2 | TC-BILL-001 | ✅ Designed |
| FR-005 | Project Manager AI | Section 3.2.1 | TC-AI-001 | ✅ Designed |
| FR-015 | Integration AI | Section 3.2.1 | TC-AI-002 | ✅ Designed |
| FR-017 | Refinement system | Section 3.2.1 | TC-RF-001 | ✅ Designed |
| FR-019 | Collaboration | Section 3.2.4 | TC-COL-001 | ✅ Designed |
| NFR-001 | PDF generation < 5 min | Section 7.1.1 | TC-PERF-001 | ⚠️ To Verify |
| NFR-006 | 99.5% uptime | Section 8.1.1 | TC-REL-001 | ⚠️ To Verify |
| NFR-007 | Encryption | Section 6.2.1 | TC-SEC-001 | ✅ Designed |

**Legend:**
- ✅ Designed: Fully specified in design
- ⚠️ To Verify: Design complete, needs validation
- ❌ Pending: Not yet designed

### 11.2 Review Comments Log

| Date | Reviewer | Section | Comment | Status | Resolution |
|------|----------|---------|---------|--------|------------|
| TBD | Architecture Team | Section 3.1 | Review high-level architecture | Pending | - |
| TBD | Security Team | Section 6 | Security review required | Pending | - |
| TBD | Product Team | Section 2.1 | Validate functional requirements | Pending | - |

---

## XII. APPROVAL & READINESS

### 12.1 Readiness Assessment

**Design Completeness:**

| Category | Completeness | Notes |
|----------|--------------|-------|
| Architecture | 95% | Minor details pending |
| Requirements | 100% | All requirements captured |
| Data Design | 100% | Schema complete |
| Security | 90% | Threat modeling complete, needs review |
| Performance | 85% | Targets defined, needs load testing |
| Risk Management | 100% | All risks identified |

**Overall Readiness: 93%**

### 12.2 Open Items

1. **Performance Testing:** Load testing required before production
2. **Security Review:** External security audit recommended
3. **Legal Review:** Terms of service, privacy policy finalization
4. **Beta Testing:** User acceptance testing plan needed

### 12.3 Next Steps

1. **Critical Design Review (CDR):** Scheduled for [TBD]
2. **Security Audit:** Schedule with third-party firm
3. **Performance Testing:** Set up load testing environment
4. **Beta Program:** Recruit 50 beta users

### 12.4 Review Decision

**PDR Review Status:** ⚠️ **CONDITIONAL APPROVAL**

**Conditions:**
1. Complete performance testing and validate targets
2. Conduct security review and address findings
3. Finalize legal documentation
4. Complete UI/UX mockups for all key screens

**Recommendation:** Proceed to detailed design phase with parallel work on open items.

---

## APPENDICES

### Appendix A: Glossary

| Term | Definition |
|------|------------|
| **MRP** | Master Research PDF - Final comprehensive research report |
| **PRP** | Pre-Production Research PDF - Unpolished assembly of sub-reports |
| **AI Agent** | Specialized AI system focused on one research domain |
| **Sub-Task** | Individual research task assigned to an AI agent |
| **Refinement** | User request to expand or modify specific research sections |
| **OSINT** | Open-Source Intelligence - Publicly available information |

### Appendix B: Acronyms

- **PDR:** Preliminary Design Review
- **CDR:** Critical Design Review
- **MRP:** Master Research PDF
- **PRP:** Pre-Production Research PDF
- **RBAC:** Role-Based Access Control
- **JWT:** JSON Web Token
- **OAuth:** Open Authorization
- **GDPR:** General Data Protection Regulation
- **SOC 2:** System and Organization Controls 2
- **API:** Application Programming Interface
- **REST:** Representational State Transfer
- **RAG:** Retrieval-Augmented Generation
- **LLM:** Large Language Model
- **SLA:** Service Level Agreement
- **AWS:** Amazon Web Services
- **ECS:** Elastic Container Service
- **RDS:** Relational Database Service
- **S3:** Simple Storage Service
- **CDN:** Content Delivery Network
- **IaC:** Infrastructure as Code
- **CI/CD:** Continuous Integration/Continuous Deployment
- **SDK:** Software Development Kit
- **DX:** Developer Experience
- **HMR:** Hot Module Replacement
- **SSO:** Single Sign-On
- **HA:** High Availability
- **PITR:** Point-in-Time Recovery

### Appendix C: References

1. **ResearchX Master Prompt** - `finest_master_prompt.md`
2. **PDR Evaluation Template** - `PDR_evaluation_template.md`
3. **OpenAI API Documentation** - https://platform.openai.com/docs
4. **Anthropic API Documentation** - https://docs.anthropic.com
5. **NestJS Documentation** - https://docs.nestjs.com
6. **React Documentation** - https://react.dev
7. **AWS Well-Architected Framework** - https://aws.amazon.com/architecture/well-architected/
8. **GDPR Compliance Guide** - https://gdpr.eu

### Appendix D: Requirements Traceability Matrix

| Requirement ID | Source | Design Section | Test Section | Status |
|----------------|--------|----------------|--------------|--------|
| FR-001 | User Story 1 | III.3.2.2 | Unit Tests | ✅ Defined |
| FR-002 | User Story 2 | III.3.2.2 | Integration Tests | ✅ Defined |
| FR-003 | User Story 3 | III.3.1 | E2E Tests | ✅ Defined |
| FR-005 | Core Feature | III.3.2.1 | Integration Tests | ✅ Defined |
| FR-006 | Core Feature | III.3.2.1 | Integration Tests | ✅ Defined |
| FR-014 | Core Feature | III.3.2.3 | Integration Tests | ✅ Defined |
| FR-015 | Core Feature | III.3.2.1 | Integration Tests | ✅ Defined |
| FR-016 | Core Feature | III.3.2.3 | Integration Tests | ✅ Defined |
| NFR-001 | Performance | V.5.1.2 | Load Tests | ✅ Defined |
| NFR-002 | Performance | V.5.1.2 | Performance Tests | ✅ Defined |
| NFR-006 | Availability | VII.8.2 | Availability Tests | ✅ Defined |
| NFR-007 | Security | VI.6.2 | Security Tests | ✅ Defined |
| NFR-010 | Compliance | VI.6.3 | Compliance Audit | ✅ Defined |

### Appendix E: Component Verification Checklist

Use this checklist during development to verify each component against the PDR:

#### E.1 Research Orchestration Components
- [ ] Project Manager AI Service
  - [ ] Task decomposition logic
  - [ ] Agent assignment algorithm
  - [ ] Success criteria definition
  - [ ] Error handling and retries
- [ ] Expert AI Agent Pool
  - [ ] Market Intelligence AI implementation
  - [ ] Consumer Psychology AI implementation
  - [ ] Engineering AI implementation
  - [ ] Legal/Policy AI implementation
  - [ ] Finance AI implementation
  - [ ] Marketing AI implementation
  - [ ] Risk Analysis AI implementation
  - [ ] OSINT AI implementation
- [ ] Integration AI Service
  - [ ] Redundancy detection
  - [ ] Cross-referencing logic
  - [ ] Executive summary generation
  - [ ] Narrative coherence checks

#### E.2 User Management Components
- [ ] Authentication Service
  - [ ] Email/password registration
  - [ ] OAuth integration (Google, GitHub)
  - [ ] JWT token generation and validation
  - [ ] Refresh token rotation
- [ ] Authorization Service
  - [ ] RBAC implementation
  - [ ] Permission checking middleware
- [ ] Subscription Management
  - [ ] Tier enforcement
  - [ ] Stripe integration
  - [ ] Billing cycle management

#### E.3 Report Generation Components
- [ ] Template Engine
  - [ ] Section templates
  - [ ] Dynamic content insertion
  - [ ] Chart/graph generation
- [ ] PDF Generator
  - [ ] HTML to PDF conversion
  - [ ] Professional styling
  - [ ] Table of contents
  - [ ] Page numbering
- [ ] Version Control
  - [ ] Version tracking
  - [ ] Delta comparison
  - [ ] Rollback functionality

#### E.4 Collaboration Components
- [ ] Real-time Comment System
  - [ ] Comment CRUD operations
  - [ ] Thread support
  - [ ] WebSocket integration
- [ ] Activity Feed
  - [ ] Event logging
  - [ ] Feed generation
  - [ ] Real-time updates
- [ ] Team Management
  - [ ] Invitation system
  - [ ] Role assignment
  - [ ] Permission enforcement

#### E.5 Data Layer Components
- [ ] PostgreSQL Schema
  - [ ] All tables created
  - [ ] Indexes optimized
  - [ ] Foreign keys configured
  - [ ] Constraints validated
- [ ] Redis Configuration
  - [ ] Cache keys defined
  - [ ] Queue configuration
  - [ ] Pub/Sub channels
- [ ] Vector Database
  - [ ] Pinecone index setup
  - [ ] Embedding generation
  - [ ] RAG implementation
- [ ] S3 Bucket Structure
  - [ ] Folder organization
  - [ ] Access policies
  - [ ] Versioning enabled

#### E.6 Integration Components
- [ ] OpenAI API Integration
  - [ ] Error handling
  - [ ] Rate limiting
  - [ ] Fallback mechanism
- [ ] Anthropic API Integration
  - [ ] Error handling
  - [ ] Rate limiting
- [ ] Stripe Integration
  - [ ] Webhook handling
  - [ ] Payment processing
  - [ ] Subscription management
- [ ] Email Service Integration
  - [ ] Template rendering
  - [ ] Delivery tracking
  - [ ] Error handling

#### E.7 Infrastructure Components
- [ ] AWS Infrastructure
  - [ ] ECS cluster setup
  - [ ] RDS instance configured
  - [ ] ElastiCache configured
  - [ ] S3 buckets created
  - [ ] CloudFront distribution
  - [ ] API Gateway setup
- [ ] CI/CD Pipeline
  - [ ] Lint and typecheck jobs
  - [ ] Test jobs (backend, frontend, e2e)
  - [ ] Build and push jobs
  - [ ] Deployment jobs (staging, production)
- [ ] Monitoring & Observability
  - [ ] Datadog integration
  - [ ] Sentry error tracking
  - [ ] CloudWatch logging
  - [ ] Custom metrics

#### E.8 Security Components
- [ ] Authentication Security
  - [ ] Password hashing (bcrypt)
  - [ ] JWT signing and verification
  - [ ] OAuth state validation
- [ ] Data Protection
  - [ ] Encryption at rest (AES-256)
  - [ ] TLS 1.3 in transit
  - [ ] Secrets management (AWS Secrets Manager)
- [ ] Input Validation
  - [ ] SQL injection prevention
  - [ ] XSS prevention
  - [ ] File upload validation
  - [ ] Rate limiting

---

## DOCUMENT SIGN-OFF

| Role | Name | Signature | Date |
|------|------|-----------|------|
| **Technical Lead** | | | |
| **Product Manager** | | | |
| **Security Officer** | | | |
| **DevOps Lead** | | | |
| **QA Lead** | | | |

---

## DOCUMENT ALIGNMENT & COMPLETENESS

This PDR document has been refined and aligned with the **ResearchX System Build Guide** (`system_build_guide.md`) as the canonical source of truth. Key alignments include:

### Technology Stack Alignment
- ✅ Frontend: React 18 + TypeScript, Vite, Tailwind, shadcn/ui, React Router v6, TanStack Query, Zustand
- ✅ Backend: Node.js 20 LTS + NestJS (single API service for MVP)
- ✅ Database: PostgreSQL 15 + Prisma
- ✅ Cache/Queue: Redis + BullMQ
- ✅ Vector DB: Pinecone
- ✅ LLM: OpenAI (primary) + Anthropic (fallback)
- ✅ PDF: Puppeteer
- ✅ Payments: Stripe
- ✅ Email: SendGrid (fallback: SES)

### Database Schema Alignment
- ✅ All canonical tables included: `users`, `refresh_tokens`, `oauth_accounts`, `subscriptions`, `research_projects`, `research_tasks`, `attachments`, `report_versions`, `team_members`, `project_invites`, `comments`, `activity_log`, `monitoring_alerts`, `monitoring_configs`, `chat_messages`, `mrp_chunks`, `stripe_events`, `benchmark_scores`
- ✅ Status values match canonical definitions
- ✅ MongoDB marked as Phase 2+ only (not MVP)

### API Endpoints Alignment
- ✅ All canonical endpoints included with correct paths (`/api/v1/...`)
- ✅ WebSocket endpoints: `/ws/research/{id}/progress`, `/ws/research/{id}/collaboration`, `/ws/notifications`
- ✅ File upload endpoints: presigned S3 uploads

### Security & Compliance
- ✅ Refresh token rotation with family-based revocation
- ✅ OAuth accounts stored in separate table
- ✅ Account deletion with 30-day grace period
- ✅ GDPR compliance requirements documented
- ✅ SOC 2 Type II target timeline included

### Data Flow Alignment
- ✅ Research generation flow matches build guide
- ✅ Queue names match canonical BullMQ queues
- ✅ Benchmark scoring synchronous within synthesis
- ✅ Embedding generation queued after PDF generation

### Status Machine Alignment
- ✅ `research_projects.status`: `submitted`, `queued`, `processing`, `refining`, `completed`, `failed`
- ✅ `research_tasks.status`: `pending`, `processing`, `completed`, `failed`
- ✅ `report_versions.status`: `generating`, `ready`, `failed`

---

