# ResearchX: Comprehensive System Build Guide

**Version:** 1.2  
**Document Type:** Unified System Architecture & Implementation Spec  
**Purpose:** Primary reference for AI-assisted (Cursor/vibe) development of the ResearchX platform  
**Last Updated:** 2026-04  
**Status:** Build Guide (implementation-ready)

---

## 0. Core Build Spec (Read this first)

This section is the **canonical source of truth** for implementation. If anything below conflicts with this section, **this section wins**.

### 0.1 Scope (MVP vs Later)

| Area | MVP (Build Now) | Later (Phase 2+) |
|------|------------------|-----------------|
| Research generation | Multi-agent orchestration, task queue, synthesis, report export | Human expert marketplace workflows, deeper OSINT automation |
| Collaboration | RBAC + invites + comments + activity feed | Real-time co-editing of report content (beyond comments) |
| Monitoring | Configurable monitors + scheduled jobs + alerts + digests | Advanced sources, custom scrapers per customer, anomaly detection |
| Billing | Stripe subscriptions + tier enforcement + usage limits | SSO/SAML, enterprise invoicing, complex entitlements |
| Clients | Web app (single SPA) | Mobile apps |

### 0.2 Opinionated Technology Choices (Canonical Defaults)

| Component | Canonical choice |
|----------|------------------|
| Frontend | React 18 + TypeScript, Vite, Tailwind, shadcn/ui, React Router v6, TanStack Query, Zustand |
| Backend API | Node.js 20 LTS + NestJS (single API service for MVP) |
| Database | PostgreSQL 15 + Prisma |
| Cache/Queue | Redis + BullMQ |
| Realtime | Socket.io (rooms per `research_project_id`) |
| Object storage | AWS S3 (reports + attachments) |
| Vector DB | Pinecone |
| LLM providers | Google Gemini (primary) + Groq (fallback) + OpenRouter (fallback-2) behind a provider-agnostic adapter with circuit breaker |
| Embeddings | Google Gemini `text-embedding-004` (768 dims) |
| PDF | Puppeteer (HTML → PDF) |
| Payments | Stripe |
| Email | SendGrid (fallback: SES) |

### 0.3 Canonical Contracts (Names, Enums, Conventions)

- **API base prefix**: `/api/v1`
- **WebSocket base**: `/ws`
- **Socket.io contract**: clients use `path: '/ws'` and connect to namespaces such as `/research/{id}/collaboration`, `/research/{id}/progress`, and `/notifications`.
- **IDs**: UUIDs for DB entities; external-facing IDs can be UUIDs (no dual-id scheme in MVP)

**RBAC roles (project-level):** `owner`, `editor`, `viewer`, `commenter`

**`research_projects.status` (MVP):**
- `submitted` (stored, not yet queued)
- `queued` (job enqueued)
- `processing` (agents running)
- `refining` (delta run for specific sections)
- `completed`
- `failed`

**`research_tasks.status` (MVP):** `pending`, `processing`, `completed`, `failed`

**Subscription tiers (MVP):** `free`, `basic`, `premium`, `enterprise`
### 0.4 Non-Functional Requirements (Targets)

- **API latency**: p95 < 500ms for non-LLM endpoints
- **Report generation time**: < 5 minutes for typical projects
- **Security**: TLS everywhere, httpOnly cookies for refresh token, audit logging for permission/billing/admin changes
- **Retention**: enforce by tier (Free 7d, Basic 6mo, Premium 2y, Enterprise configurable)

### 0.5 Canonical Status Machine (`research_projects.status`)

```mermaid
stateDiagram-v2
  submitted --> queued
  submitted --> failed
  queued --> processing
  queued --> failed
  processing --> completed
  processing --> failed
  completed --> refining
  refining --> completed
  refining --> failed
  failed --> processing : retry
  failed --> queued : re-enqueue
```

## Table of Contents

0. [Core Build Spec (Read this first)](#0-core-build-spec-read-this-first)
1. [Executive Summary & System Overview](#1-executive-summary--system-overview)
2. [System Architecture](#2-system-architecture)
3. [Core Components & Modules](#3-core-components--modules)
4. [Feature Specifications](#4-feature-specifications)
5. [Data Flow & System Integration](#5-data-flow--system-integration)
6. [Technical Implementation Guidelines](#6-technical-implementation-guidelines)
7. [API Specifications & Interfaces](#7-api-specifications--interfaces)
8. [Data & Storage Design](#8-data--storage-design)
9. [Security, Privacy & Compliance](#9-security-privacy--compliance)
10. [Performance & Scalability](#10-performance--scalability)
11. [Development Workflow & Best Practices](#11-development-workflow--best-practices)
12. [Validation & Testing Strategy](#12-validation--testing-strategy)
13. [Deployment & Operations](#13-deployment--operations)
14. [Appendices](#14-appendices)

---

## 1. Executive Summary & System Overview

### 1.1 System Purpose

**ResearchX** is an intelligent, AI-powered research automation platform that transforms raw business ideas or any tech ideas into comprehensive, publication-ready research reports. The system addresses a critical gap in the entrepreneurial ecosystem: the inability to efficiently conduct multi-dimensional, domain-expert research before committing resources to an idea. It fills the main gap between the idea and the actual implementation.

### 1.2 Core Value Proposition

- **50x faster** than traditional consulting (hours vs. weeks)
- **20x cheaper** than hiring consultants ($49-$499/month vs. $5K-$50K per project)
- **Multi-agent specialization** vs. single AI models
- **Iterative refinement** with version control
- **Collaborative** team features with role-based access
- **Ongoing monitoring** with live market tracking

### 1.3 Target Users

- **Primary:** Aspiring entrepreneurs and startup founders validating business ideas
- **Secondary:** Innovation consultants, business advisors, and corporate innovation teams
- **Tertiary:** Students, researchers, and investors conducting due diligence

### 1.4 AI-Centric Solution Architecture

ResearchX employs a **hierarchical multi-agent AI orchestration system**:

1. **Project Manager AI (Orchestrator):** Decomposes ideas into specialized research tasks, like sub-research tasks
2. **Expert AI Agents:** Domain-specialized agents (Market Intelligence, Legal/Policy, Finance, Engineering, etc.) conduct deep and accurate research on their specific domain, like on a given sub-research task
3. **Integration AI (Synthesizer):** Ensures coherence, cross-references, and professional formatting of the sub-research tasks into a complete and comprehensive research report
4. **AI Research Assistant (Chat):** RAG-powered conversational interface for Q&A and refinement

### 1.5 System Scope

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

---

## 2. System Architecture

### 2.1 High-Level Architecture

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
│  │  API Gateway (AWS API Gateway) *                         │   │
│  │  - TLS Termination │ WAF │ Logging                       │   │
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
│  ┌────────────┐  ┌────────────┐  ┌────────────┐  ┌────────────┐ │
│  │  Google    │  │    Groq    │  │ OpenRouter │  │ Perplexity │ │
│  │  Gemini    │  │  (Llama)   │  │  (multi)   │  │    AI      │ │
│  └────────────┘  └────────────┘  └────────────┘  └────────────┘ │
└─────────────────────────────────────────────────────────────────┘
                              ↓
┌─────────────────────────────────────────────────────────────────┐
│                      DATA & STORAGE LAYER                       │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐              │
│  │ PostgreSQL  │  │   Redis     │  │  Pinecone   │              │
│  │   (RDS)     │  │(ElastiCache)│  │ (Vector DB) │              │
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
│  │              Redis + BullMQ (Jobs)                       │   │
│  └──────────────────────────────────────────────────────────┘   │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐              │
│  │  Research   │  │     PDF     │  │  Monitoring │              │
│  │   Workers   │  │   Workers   │  │   Workers   │              │
│  └─────────────┘  └─────────────┘  └─────────────┘              │
└─────────────────────────────────────────────────────────────────┘
```

*OpenSearch is **optional** for MVP. Prefer CloudWatch Logs + PostgreSQL unless you need advanced full-text search or log querying.

*AWS API Gateway is **optional** for MVP. NestJS handles rate limiting and authentication directly. API Gateway is an infrastructure layer for TLS termination and WAF protection—not required for local development or initial deployment.

### 2.2 Logical Layer Design

#### 2.2.1 Frontend Layer
- **Framework:** React 18 with TypeScript
- **Components:**
  - Dashboard (Project Management, Portfolio)
  - Research Workspace (Progress, Collaboration, Chat)
  - Report Viewer (PDF Viewer, Annotations)
  - Admin Panel (System Management)

#### 2.2.2 API Gateway Layer
- **Authentication & Authorization:** JWT, OAuth2
- **Rate Limiting & Throttling:** Per-tier limits
- **Request Routing & Load Balancing:** Distributed routing
- **API Versioning:** Semantic versioning (v1, v2, etc.)

#### 2.2.3 Application Service Layer
- **Auth Service:** User authentication and session management
- **User Service:** Profile and preference management
- **Billing Service:** Subscription and payment processing
- **Research Orchestrator:** End-to-end research workflow management
- **Refinement Service:** Iterative improvement handling
- **Collaboration Service:** Multi-user access and real-time updates
- **Report Generator:** PDF/DOCX generation and formatting
- **Monitoring Service:** Live market tracking and alerts
- **Chat Assistant:** RAG-based conversational AI

#### 2.2.4 AI Orchestration Layer
- **Project Manager AI:** Task decomposition and coordination
- **Expert AI Agents:** Domain-specific research execution
- **Integration AI:** Synthesis and coherence enforcement

#### 2.2.5 Data & Storage Layer
- **PostgreSQL:** Primary relational database (user data, projects, metadata, analytics)
- **Redis:** Caching and queue management
- **Pinecone:** Vector database for RAG embeddings
- **OpenSearch (Optional):** Full-text search / log indexing (use only if needed; MVP can run with CloudWatch Logs + PostgreSQL)
- **AWS S3:** File storage (PDFs, attachments)
- **MongoDB:** Phase 2+ only (not used in MVP)

#### 2.2.6 Message Queue & Workers
- **Queue System (Canonical):** BullMQ (Node.js) backed by Redis
- **Worker Types:**
  - Research Workers: Execute AI agent tasks
  - PDF Workers: Generate and format documents
  - Monitoring Workers: Web scraping and data collection

---

## 3. Core Components & Modules

### 3.1 Research Orchestration Subsystem

**Purpose:** Manages the end-to-end research generation workflow

#### 3.1.1 Project Manager AI Service

**Responsibilities:**
- Analyze idea complexity and scope
- Decompose into specialized sub-tasks
- Assign tasks to Expert AIs
- Define success criteria
- Coordinate execution sequence

**Input:**
- User's idea submission form
- Context graph from NLP module
- User preferences and constraints

**Output:**
- Structured task list with agent assignments
- Task dependencies graph
- Estimated completion time per task, and other required details for the task and the system to work correctly.

**Implementation Details:**
- **Model:** GPT-4 Turbo or Claude 3 Opus (with function calling)
- **Process:**
  1. Idea Analysis: Understand complexity, scope, industry, location
  2. Task Decomposition: Generate sub-tasks (e.g., "Competitive Landscape Analysis")
  3. Agent Assignment: Match sub-tasks to expert agents
  4. Success Criteria: Define deliverables and quality metrics
  5. Dependency Mapping: Identify parallel vs. sequential tasks

#### 3.1.2 Expert AI Agent Pool

**Architecture:** 10+ specialized AI agents, each with domain-specific knowledge

**Core Agents:**

1. **Market Intelligence AI**
   - **Model:** GPT-4 with web search capabilities
   - **Knowledge Sources:** Crunchbase, industry reports, news articles
   - **Output:** Competitive analysis, market sizing, SWOT analysis
   - **Deliverables:** JSON structured data + Markdown report

2. **Consumer Psychology AI**
   - **Model:** GPT-4 with behavioral economics knowledge
   - **Knowledge Sources:** Academic papers, consumer research, social sentiment
   - **Output:** Target audience profiles, pain points, psychographics

3. **Engineering AI**
   - **Model:** GPT-4 with technical knowledge base
   - **Knowledge Sources:** Technical documentation, Stack Overflow, GitHub
   - **Output:** Tech stack recommendations, development timeline, architecture suggestions

4. **Legal/Policy AI**
   - **Model:** GPT-4 with legal knowledge base
   - **Knowledge Sources:** Government databases, legal documents, compliance guides
   - **Output:** Regulatory requirements, compliance checklist, risk assessment

5. **Finance AI**
   - **Model:** GPT-4 with financial modeling capabilities
   - **Knowledge Sources:** Industry benchmarks, funding databases, financial reports
   - **Output:** Startup costs, revenue projections, funding options

6. **Marketing AI**
   - **Model:** GPT-4 with marketing expertise
   - **Knowledge Sources:** Marketing case studies, growth hacking resources
   - **Output:** Go-to-market strategy, channels, messaging, growth tactics

7. **Risk Analysis AI**
   - **Model:** GPT-4 with risk assessment framework
   - **Knowledge Sources:** Industry risk databases, failure case studies
   - **Output:** Risk identification, mitigation strategies, probability assessment

8. **OSINT AI (Premium+)**
   - **Model:** GPT-4 with OSINT capabilities
   - **Knowledge Sources:** Patent databases, grant databases, job boards, social media
   - **Output:** IP analysis, funding opportunities, hiring signals, sentiment analysis

**Agent Execution Pattern:**
- Each agent receives isolated sub-task context
- Executes domain-specific research independently
- Returns structured report (JSON + Markdown)
- Agents run in parallel when possible
- Results stored in `research_tasks` table

#### 3.1.3 Integration AI Service

**Purpose:** Ensure coherence, cross-references, and professional formatting

**Input:** Complete PRP (Pre-Production Research PDF) with all sections

**Process:**
1. **Holistic Reading:** Analyze entire document for coherence
2. **Gap Identification:** Find missing connections or contradictions
3. **Cross-Reference Generation:** Add section references (e.g., "See Financial Projections in Section 6")
4. **Executive Summary Generation:** Synthesize key findings
5. **Next Steps Generation:** Create actionable action plan
6. **Formatting:** Apply professional styling, charts, graphs

**Critical Rule:** Integration AI **does not alter factual content**—only improves connectivity and presentation.

**Output:** Master Research PDF (MRP) with:
- Executive Summary
- All research sections with cross-references
- Visualizations and charts
- Citations and bibliography
- Next Steps action plan

### 3.2 User Management Subsystem

#### 3.2.1 Authentication Service

**Components:**
- JWT-based authentication
- OAuth 2.0 integration (Google, GitHub)
- Password hashing (bcrypt, cost factor: 12)
- Session management
- Refresh token rotation

**Password Requirements:**
- Minimum 12 characters
- Mix of uppercase, lowercase, numbers, symbols
- Password strength meter in UI
- Rate limiting: 5 attempts per 15 minutes
- Account lockout after 10 failed attempts (1 hour)

**JWT Token Structure:**
```typescript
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
- Token rotation on refresh
- Blacklist revoked tokens in Redis

#### 3.2.2 Authorization Service (RBAC)

**Role Definitions:**

| Role | Permissions |
|------|-------------|
| **Owner** | Full control: read, write, delete, invite, manage billing |
| **Editor** | Read, write, invite (viewer/commenter only), request refinements |
| **Viewer** | Read-only: view report, download PDF |
| **Commenter** | Read + add comments, no edits |

**Collaboration billing policy:** the project owner's tier unlocks collaboration for invited users. Invitees do not need their own Premium tier to accept or use a shared project.

**Permission Checks:**
- Middleware validates permissions on every request
- Project-level and section-level permissions
- Audit log for permission changes

#### 3.2.3 Subscription Management

**Tiers:**
- **Free:** 1 research/month, 7-day retention
- **Basic:** 5 researches/month, 6-month retention
- **Premium:** Unlimited, 2-year retention, collaboration, monitoring
- **Enterprise:** Custom limits, white-label, API access, SSO

**Chat Limits (per project):**
- **Free:** 50 messages/project
- **Basic:** 500 messages/project
- **Premium:** 5,000 messages/project
- **Enterprise:** Unlimited

**Integration:** Stripe for payment processing

### 3.3 Report Generation Subsystem

#### 3.3.1 Template Engine

**Components:**
- Pre-defined MRP sections: whenever the project manager AI decomposes the idea into subtasks it should also create the pre-defined MRP sections with the correct content and structure.
- Dynamic content insertion
- Chart/graph generation
- Citation management

**Template Structure:**
1. Cover Page
2. Executive Summary
3. Table of Contents
4. Market Analysis
5. Technical Feasibility
6. Legal & Regulatory
7. Financial Projections
8. Marketing Strategy
9. Risk Assessment
10. Action Plan
11. Bibliography ... and other sections as needed.

Sections on MRP should be defined based on the research, how the project manager AI decomposes the idea into subtasks, and the deliverables of each of the subtasks.

#### 3.3.2 PDF Generator

**Technology:** Puppeteer (Headless Chrome)

**Features:**
- HTML → PDF conversion
- Professional styling
- Table of contents generation
- Page numbering and headers
- Multi-format export (PDF, DOCX, HTML, Markdown)

**Performance Target:** < 5 minutes for complete MRP

#### 3.3.3 Version Control

**Features:**
- Track all iterations
- Delta comparison
- Rollback capability
- Version comments and notes

**Storage:** S3 with versioning enabled

### 3.4 Collaboration Subsystem

#### 3.4.1 Real-Time Comment System

**Components:**
- Comment threads on specific sections
- @mentions for notifications
- Resolve/unresolve comments
- WebSocket integration for live updates

**Implementation:**
- WebSocket (Socket.io) for real-time sync
- Redis Pub/Sub for event broadcasting
- Database storage in `comments` table

#### 3.4.2 Activity Feed

**Components:**
- Event logging (created, refined, commented, invited, etc.)
- Feed generation with filtering
- Real-time updates via WebSocket
- Chronological timeline view

**Storage:** `activity_log` table in PostgreSQL

#### 3.4.3 Team Management

**Features:**
- Multi-user access per project
- Role-based permissions
- Invitation system (email-based)
- Online/offline status indicators

**Storage:** `team_members` table with role assignments

### 3.5 Monitoring & Alerts Subsystem

#### 3.5.1 Web Scraper Workers

**Responsibilities:**
- Monitor competitor websites
- Track news mentions
- Detect pricing changes
- Collect market signals

**Technology (Canonical):** Node.js-based scraping with **Playwright** (dynamic sites) and **Cheerio** (static HTML) + rate limiting

#### 3.5.2 Regulatory Tracker

**Responsibilities:**
- Government website monitoring
- Legal database subscriptions
- Industry publication feeds
- Compliance update detection

#### 3.5.3 Alert Engine

**Features:**
- Threshold-based triggers
- User preference filtering
- Multi-channel delivery (email, in-app) — SMS is Phase 2+
- Severity levels (low, medium, high, critical)

**Storage:** `monitoring_alerts` table

---

## 4. Feature Specifications

### 4.0 Feature Inventory (Build Checklist)

This is the **canonical feature list**. Every feature MUST map to: **UI surface(s)**, **API route(s)**, **DB table(s)**, and (if async) **job(s)/queue(s)**.

Legend:
- **UI**: Web app pages/components
- **API**: `/api/v1/...`
- **DB**: PostgreSQL tables
- **Jobs**: BullMQ queues/jobs
- **Phase**: MVP or Later

#### Auth & Identity
- **FR-001 Register/Login/Logout/Refresh** (Phase: MVP)
  - UI: Auth pages
  - API: `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`, `POST /auth/refresh`, `GET /auth/me`
  - DB: `users`, `refresh_tokens` (MVP add), `activity_log` (audit-style events)
  - Jobs: `notifications:email` (welcome/verification; optional)

- **FR-002 Email verification + password reset** (Phase: MVP)
  - UI: Verify email, forgot/reset password
  - API: `POST /auth/forgot-password`, `POST /auth/reset-password`, `POST /auth/verify-email`
  - DB: `email_verification_tokens`, `password_reset_tokens`
  - Jobs: `notifications:email`

- **FR-003 OAuth (Google/GitHub)** (Phase: MVP)
  - UI: “Continue with …”
  - API: `POST /auth/oauth/{provider}`
  - DB: `oauth_accounts`

- **FR-004 MFA (TOTP)** (Phase: Later)
  - UI: Security settings
  - API: `POST /auth/mfa/enable`, `POST /auth/mfa/verify`, `POST /auth/mfa/disable`
  - DB: `mfa_factors`, `mfa_recovery_codes`

#### Projects & Research Orchestration
- **FR-010 Submit research project** (Phase: MVP)
  - UI: Idea intake form
  - API: `POST /research/submit`
  - DB: `research_projects`, `attachments`
  - Jobs: `research:submissions`

- **FR-011 Orchestrate tasks (Project Manager AI)** (Phase: MVP)
  - UI: Progress view
  - API: internal worker orchestration (no direct public route required)
  - DB: `research_tasks`
  - Jobs: `research:submissions` (fan-out to per-task jobs)

- **FR-012 Execute expert agent tasks (parallel)** (Phase: MVP)
  - UI: Progress updates per section
  - API: internal
  - DB: `research_tasks` (result JSON + markdown)
  - Jobs: `research:tasks`

- **FR-013 Integration/Synthesis + final assembly** (Phase: MVP)
  - UI: “Generating report…”
  - API: internal
  - DB: `report_versions` (MVP add)
  - Jobs: `research:synthesis`, `pdf:generation`

- **FR-014 Project listing + detail + status** (Phase: MVP)
  - UI: Dashboard list, project detail page
  - API: `GET /research/list`, `GET /research/{id}`, `GET /research/{id}/status`
  - DB: `research_projects`, `benchmark_scores`

- **FR-015 Portfolio + comparison** (Phase: Later)
  - UI: Portfolio dashboard, compare screen
  - API: `GET /portfolio`, `POST /portfolio/compare`, `GET /portfolio/analytics`
  - DB: `research_projects` (status/tags), `project_tags` (optional)

#### Reports & Versioning
- **FR-020 Download/export report (PDF/Docx/MD)** (Phase: MVP)
  - UI: Report viewer + download/export buttons
  - API: `GET /research/{id}/download`, `POST /research/{id}/export`
  - DB: `report_versions`, `attachments`
  - Jobs: `pdf:generation`, `exports:generation`

- **FR-021 Version history + rollback** (Phase: MVP)
  - UI: Versions tab + diff/rollback actions
  - API: `GET /research/{id}/versions`, `POST /research/{id}/rollback`
  - DB: `report_versions`, `research_projects` (parent_version_id)

- **FR-022 White-label templates** (Phase: Later)
  - UI: Branding settings
  - API: `GET /branding`, `PUT /branding`
  - DB: `branding_settings`, `report_templates`

#### Collaboration
- **FR-030 Team invites + roles** (Phase: MVP)
  - UI: Team management modal
  - API: `POST /research/{id}/invite`, `POST /research/invites/accept`, `POST /research/{id}/invites/{inviteId}/revoke`, `POST /research/{id}/invites/{inviteId}/resend`, `GET /research/{id}/members`, `PUT /research/{id}/members/{userId}/role`, `DELETE /research/{id}/members/{userId}`
  - DB: `team_members`, `project_invites`
  - Jobs: `notifications:email`

- **FR-031 Comments + threads + resolve** (Phase: MVP)
  - UI: Comment panel per section
  - API: `POST /research/{id}/comments`, `GET /research/{id}/comments`, `PUT /research/{id}/comments/{commentId}`, `DELETE /research/{id}/comments/{commentId}`
  - DB: `comments`
  - Jobs: none (realtime via WS)

- **FR-032 Activity feed** (Phase: MVP)
  - UI: Activity timeline
  - API: `GET /research/{id}/activity`
  - DB: `activity_log`

#### Chat (RAG)
- **FR-040 Chat Q&A grounded in report** (Phase: MVP)
  - UI: Chat assistant panel
  - API: `POST /research/{id}/chat`, `GET /research/{id}/chat/history`, `DELETE /research/{id}/chat/history`
  - DB: `chat_messages`, `mrp_chunks` (metadata; vectors in Pinecone)
  - Jobs: `embeddings:generate` (async allowed)

#### Monitoring & Alerts
- **FR-050 Enable monitoring + configure sources** (Phase: MVP)
  - UI: Monitoring settings
  - API: `POST /research/{id}/monitoring/enable`, `PUT /research/{id}/monitoring/preferences`, `DELETE /research/{id}/monitoring/disable`, `GET /research/{id}/monitoring/alerts`, `PUT /research/{id}/monitoring/alerts/{alertId}/read`
  - DB: `monitoring_configs`, `monitoring_alerts`
  - Jobs: `monitoring:scrape`, `notifications:email`, `digests:weekly`

#### Billing & Entitlements
- **FR-060 Stripe subscription management** (Phase: MVP)
  - UI: Billing page
  - API: `POST /billing/subscribe`, `PUT /billing/update`, `POST /billing/cancel`, `GET /billing/subscription`, `GET /billing/invoices`
  - DB: `subscriptions`, `stripe_events`

- **FR-062 Stripe webhooks + idempotency** (Phase: MVP)
  - UI: n/a
  - API: `POST /billing/webhooks/stripe`
  - DB: `stripe_events`

- **FR-061 Tier enforcement (limits + retention)** (Phase: MVP)
  - UI: Limit banners, upgrade prompts
  - API: enforced via middleware on protected routes
  - DB: `subscriptions`, `usage_counters` (optional)

#### Admin & Ops
- **FR-070 Health/ready + metrics** (Phase: MVP)
  - UI: Admin/ops only
  - API: `GET /health`, `GET /ready`, `GET /metrics`
  - DB: n/a

- **FR-071 Admin job replay + dead-letter review** (Phase: Later)
  - UI: Admin jobs screen
  - API: `POST /admin/jobs/{id}/retry`, `GET /admin/jobs/failed`
  - DB: `job_runs` (optional) or BullMQ introspection

### 4.1 Core Features

#### 4.1.1 Idea Intake & Context Extraction

**Functional Requirements:**
- Multi-format input support (text, file upload, voice-to-text)
- Structured form fields: Title, Description, Location, Industry, Budget, Timeline
- Optional attachments (reference documents, sketches)
- Real-time validation and suggestions
- Context graph generation (entities, relationships, keywords)

**Technical Specifications:**
- NLP model: GPT-4 or Claude for concept extraction
- Entity recognition: spaCy or similar NER models
- Context graph storage: Neo4j or similar graph database (optional)
- Input validation: Client-side (Zod) and server-side validation

**Form Fields:**
```typescript
interface IdeaSubmission {
  title: string;                    // Required, max 500 chars
  description: string;              // Required, min 200 words
  target_locations: string[];       // Array of locations
  industry: string;                 // Required
  implementation_intent: string;    // start_business, validate_idea, etc.
  budget_range: string;             // e.g., "50000-100000"
  timeline_goal: string;            // e.g., "6_months"
  constraints: string[];            // Optional array
  attachments: string[];            // S3 URLs
}
```

#### 4.1.2 Topic Decomposition

**Functional Requirements:**
- Automatic identification of research domains
- Sub-task generation with clear deliverables
- Agent assignment logic based on domain expertise
- Success criteria definition for each sub-task
- Dependency mapping between sub-tasks

**Technical Specifications:**
- LLM reasoning: Chain-of-thought prompting
- Taxonomy database: Pre-defined domain taxonomies
- Task queue (Canonical): BullMQ (Node.js) backed by Redis

**Output Format:**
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

#### 4.1.3 Literature & Market Data Aggregation

**Functional Requirements:**
- Multi-source data collection (academic papers, market reports, news, social media)
- API integration with 10+ external sources
- Web scraping with rate limiting and respect for robots.txt
- Data deduplication and quality filtering
- Source credibility scoring

**External Data Sources:**
- **Academic:** arXiv, Semantic Scholar, PubMed, Google Scholar, IEEE Xplore, ACM Digital Library
- **Market Data:** Crunchbase, PitchBook, Statista, Industry Reports (Gartner, Forrester)
- **Regulatory:** Government databases, USPTO/EPO/WIPO, Legal databases
- **Social:** Reddit API, Twitter API, News APIs

**Technical Specifications:**
- Scraping framework (Canonical): Playwright + Cheerio
- Rate limiting: Redis-based throttling
- Data storage (Canonical): PostgreSQL (metadata) + S3 (raw artifacts); OpenSearch is optional for search/indexing
- Quality filters: Relevance scoring, recency weighting

#### 4.1.4 Semantic Summarization

**Functional Requirements:**
- Multi-document summarization preserving key insights
- Domain-specific summarization (technical vs. business language)
- Configurable summary length (executive summary vs. detailed)
- Preserve citations and source attribution
- Extract key metrics and numbers

**Technical Specifications:**
- Summarization models: BART, T5, or GPT-4 for abstractive summarization
- Document parser: PDF, DOCX, HTML parsing
- Text ranking: TF-IDF, BM25, or neural ranking models
- Citation preservation: Named entity linking to sources

#### 4.1.5 Automated Citation Management

**Functional Requirements:**
- Automatic citation extraction from sources
- Multiple citation formats (APA, MLA, IEEE, Chicago)
- Citation validation (DOI lookup, URL verification)
- In-text citation insertion
- Bibliography generation

**Technical Specifications:**
- Reference manager APIs: Zotero, CrossRef, DOI.org
- Citation parser: Regular expressions + ML models
- Format conversion: Citation style language (CSL) processor
- Validation service: DOI resolver, URL checker

#### 4.1.6 Report Generation

**Functional Requirements:**
- Multi-format export (PDF, DOCX, HTML, Markdown)
- Professional templates with customizable branding
- Section-based structure (Executive Summary, Market Analysis, etc.)
- Visualizations (charts, graphs, tables)
- Table of contents and cross-references
- Page numbering and headers/footers

**Technical Specifications:**
- PDF generation: Puppeteer (Headless Chrome)
- DOCX generation: docx library or similar
- Template engine (Canonical): Handlebars
- Visualization (Canonical): Chart.js (rendered into HTML for Puppeteer)
- Cloud storage: AWS S3

#### 4.1.7 Collaboration & Versioning

**Functional Requirements:**
- Multi-user access with role-based permissions (Owner, Editor, Viewer, Commenter)
- Real-time collaboration (WebSocket-based)
- Comment threads on specific sections
- Version history with diff view
- Activity log tracking
- Notification system (email, in-app)

**Technical Specifications:**
- Real-time sync (Canonical): Socket.io (WebSocket)
- Version control: Database versioning with parent_version_id
- Permission system: RBAC (Role-Based Access Control)
- Activity logging: Event sourcing pattern
- Notification service: SendGrid, Postmark, or similar

#### 4.1.8 AI Research Assistant (Chat)

**Functional Requirements:**
- Context-aware Q&A about generated research
- Explanation of complex concepts
- Scenario analysis ("what-if" questions)
- Research expansion requests
- Chat history persistence
- Export chat as supplementary document

**Technical Specifications:**
- RAG system (Canonical): Pinecone + embedding models
- Conversational LLM: GPT-4 or Claude with conversation memory
- Context retrieval: Semantic search over MRP content
- Chat storage: Database with message threading
- Export: Markdown or PDF generation

**RAG Implementation Details:**
- **Chunking Strategy:** Section-based chunks (each section = 1 chunk), 50 token overlap, max 1000 tokens
- **Embedding Model (Canonical):** Google Gemini `text-embedding-004` (768 dimensions)
- **Retrieval:** Top-k: 3-5 most relevant sections, cross-encoder reranking
- **Generation:** GPT-4 or Claude, temperature: 0.3 (for factual accuracy)

#### 4.1.9 Benchmark Scoring System

**Functional Requirements:**
- 5-dimensional scoring system (1-10 scale)
- Market Viability score
- Implementation Difficulty score
- Competitive Advantage score
- Financial Feasibility score
- Overall Success Probability score
- Visual score displays (radar charts, bar charts)
- Anonymous benchmarking against database

**Scoring Dimensions:**
1. **Market Viability (1-10):** Market size, growth potential, demand indicators
2. **Implementation Difficulty (1-10):** Technical complexity, resource requirements, timeline
3. **Competitive Advantage (1-10):** Differentiation, barriers to entry, unique value
4. **Financial Feasibility (1-10):** Capital requirements, revenue potential, profitability
5. **Overall Success Probability (1-10):** Weighted average with reasoning

**Storage:** `benchmark_scores` table with reasoning JSONB field

#### 4.1.10 Iterative Refinement

**Functional Requirements:**
- Section-specific refinement requests
- Delta updates (only regenerate changed sections)
- Version control (v1.0, v1.1, etc.)
- Cached results for unchanged sections
- Rollback to previous versions

**Implementation:**
- Store parent_version_id in research_projects table
- Cache agent results in research_tasks table
- Only re-run agents for requested sections
- Maintain full version history in S3

#### 4.1.11 Action Plan Generator

**Functional Requirements:**
- Convert MRP to actionable project plan
- Gantt chart generation
- Milestone definitions
- Resource allocation recommendations
- Timeline estimation
- Export to project management tools (Notion, Asana, Trello)

**Technical Specifications:**
- Planning AI: GPT-4 with structured output
- Gantt chart: Chart.js or D3.js
- Export formats: JSON, CSV, project management tool APIs

#### 4.1.12 Live Market Monitoring

**Functional Requirements:**
- Competitor tracking (new entrants, product launches, funding)
- Regulatory update monitoring
- Market trend tracking
- Alert system (email, in-app) — SMS is Phase 2+
- Weekly digest emails
- Quarterly automated report refresh
- Threshold-based alerts

**Implementation:**
- Scheduled workers for periodic checks
- Web scraping with rate limiting
- Alert generation based on user preferences
- Storage in `monitoring_alerts` table

#### 4.1.13 White-Label Reports

**Functional Requirements:**
- Custom branding (logo, colors)
- Template library (3-5 templates)
- Custom header/footer
- Client portal (basic)

**Technical Specifications:**
- Template engine: Handlebars with custom variables
- Branding storage: User settings in database
- PDF generation: Apply branding during Puppeteer rendering

#### 4.1.14 Idea Portfolio Management

**Functional Requirements:**
- Multi-idea storage and comparison
- Tag and categorization system
- Status tracking (Researched, In Progress, Launched, Paused, Abandoned)
- Side-by-side comparison (2-5 ideas)
- Comparison matrices and visualizations
- Portfolio analytics dashboard
- "Best Idea" recommendation engine

**Storage:** `research_projects` table with tags and status fields

#### 4.1.15 OSINT Integration

**Functional Requirements:**
- Patent database integration (USPTO, EPO, WIPO)
- Government grant database searches
- Job postings analysis
- Academic research integration
- Social sentiment analysis
- Dedicated OSINT AI agent

**APIs:**
- USPTO Patent API: `https://ped.uspto.gov/api`
- EPO Open Patent Services: `https://ops.epo.org/3.2`
- WIPO Global Brand Database: `https://www3.wipo.int/branddb`
- Data.gov API: `https://api.data.gov`

#### 4.1.16 Expert Human Review

**Functional Requirements:**
- Expert network (vetted professionals)
- Expert matching (based on idea domain)
- Review service tiers (Basic, Comprehensive, Advisory)
- Rating and review system
- NDA protection
- Payment processing

**Implementation:**
- Expert marketplace database
- Matching algorithm based on domain expertise
- Review workflow with approval gates
- Integration with payment system

---

## 5. Data Flow & System Integration

### 5.1 Research Generation Flow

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

### 5.2 Collaborative Editing Flow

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

### 5.3 Refinement Flow

```
User requests refinement on Section X
     ↓
[POST /api/v1/research/{id}/refine]
     ↓
[Identify affected agents for Section X]
     ↓
[Check cache for unchanged sections]
     ↓
[Re-run only affected agents]
     ↓
[Integration AI updates only Section X]
     ↓
[Generate new PDF version]
     ↓
[Update version number in database]
     ↓
[Store in S3 with version path]
     ↓
[Notify user of completion]
```

### 5.4 AI Chat Assistant Flow

```
User asks question
     ↓
[Generate query embedding]
     ↓
[Semantic search in Pinecone: top-k sections]
     ↓
[Retrieve context from MRP sections]
     ↓
[Send context + question to LLM]
     ↓
[Generate response with citations]
     ↓
[Save to chat_messages table]
     ↓
[Return response to user]
```

---

## 6. Technical Implementation Guidelines

### 6.1 Technology Stack

#### 6.1.1 Frontend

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

#### 6.1.2 Backend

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

#### 6.1.3 AI/ML Layer

| Component | Technology | Justification |
|-----------|------------|---------------|
| Primary LLM | **Google Gemini Flash** | Cost-effective, large context window (1M tokens), JSON mode |
| Secondary LLM | **Groq (Llama)** | Fast inference fallback, good for structured outputs |
| Tertiary LLM | **OpenRouter** | Multi-model routing fallback for availability |
| Web Search | **Perplexity API** | AI-powered search with citations |
| Embeddings | **Google Gemini text-embedding-004** | Cost-effective, 768 dimensions |
| Vector DB | **Pinecone** | Managed, scalable, excellent SDK |
| Prompt Management | **LangChain** | Agent orchestration, prompt templates, chains |
| Token Tracking | **Helicone** | LLM observability, cost tracking |

**Provider-Agnostic LLM Adapter Interface:**
```typescript
interface LLMProvider {
  chat(params: {
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
    model?: string;
    temperature?: number;
    max_tokens?: number;
    response_format?: { type: 'json_object' } | { type: 'text' };
  }): Promise<{ content: string; usage: { prompt_tokens: number; completion_tokens: number } }>;
  
  embed(params: {
    input: string | string[];
    model?: string;
  }): Promise<{ embeddings: number[][]; usage: { total_tokens: number } }>;
}

// Implementations: GeminiProvider, GroqProvider, OpenRouterProvider
// Fallback logic (Canonical): Gemini → Groq → OpenRouter (with circuit breaker per provider)
// Retry rules: only failover on timeout/5xx/provider outage; do not failover on deterministic 4xx validation errors.
```

#### 6.1.4 Infrastructure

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
| Logging | **CloudWatch Logs** (optional: OpenSearch export) | Centralized logging, searchable if exported |
| Secrets | **AWS Secrets Manager** | Automatic rotation, encryption |

#### 6.1.5 DevOps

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

### 6.2 Development Environment Setup

See **Section 11.1** for the canonical local dev stack and project structure. (Duplicated here originally; removed to keep the guide smaller and reduce AI confusion.)

### 6.3 Code Organization Principles

#### 6.3.1 Modularity

- **Microservices Boundaries:**
  - Authentication Service
  - Research Orchestration Service
  - Report Generation Service
  - Collaboration Service
  - Monitoring Service

- **Shared Libraries:**
  - Common types/interfaces
  - Utility functions
  - Database models (Prisma schema)
  - API clients

#### 6.3.2 Code Quality Standards

- **TypeScript:** Strict mode enabled
- **ESLint + Prettier:** Enforced in CI
- **Code Coverage:** 80%+ requirement
- **Documentation:** Inline comments for complex logic, README files per service
- **API Documentation:** OpenAPI/Swagger auto-generated

---

## 7. API Specifications & Interfaces

### 7.1 REST API Endpoints

#### 7.1.1 Authentication Endpoints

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

**Resend Verification:**
- Rate limited: 1 request per 60 seconds per email
- Returns 200 even if email not found (prevents enumeration)

**Account Deletion (`DELETE /users/me`):**
- Soft-delete: sets `users.status = 'deleted'`, anonymizes PII
- 30-day grace period for recovery (user can contact support)
- After 30 days: hard-delete all user data, research projects, S3 artifacts
- Triggers `retention-cleanup` job for immediate processing

**Request/Response Examples:**

```typescript
// POST /api/v1/auth/register
{
  "email": "user@example.com",
  "password": "SecurePassword123!",
  "first_name": "John",
  "last_name": "Doe"
}

// Response
{
  "user": {
    "id": "uuid",
    "email": "user@example.com",
    "tier": "free"
  },
  "access_token": "jwt_token"
}

// Refresh token delivery (MVP):
// - Refresh token is set as an httpOnly cookie by the server (not returned in JSON)
// - Example header: Set-Cookie: refresh_token=...; HttpOnly; Secure; SameSite=Lax; Path=/api/v1/auth/refresh
```

#### 7.1.2 Research Management Endpoints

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
  "attachments": ["s3://bucket/file1.pdf"]
}
```

**Research Status Response:**
```json
{
  "research_id": "res_abc123",
  "status": "processing",
  "progress": 65,
  "current_stage": "Market Analysis",
  "estimated_completion": "2024-01-15T14:30:00Z",
  "completed_sections": ["Competitive Analysis", "Target Audience"],
  "pending_sections": ["Financial Modeling", "Go-to-Market"]
}
```

**Refine Request (`POST /research/{id}/refine`):**
```json
{
  "sections": ["Market Analysis", "Financial Projections"],
  "instructions": "Add more detail on competitor pricing and include Series A funding benchmarks",
  "base_version_number": 1
}
```

**Rollback Request (`POST /research/{id}/rollback`):**
```json
{
  "target_version_number": 2
}
```

**Export Request (`POST /research/{id}/export`):**
```json
{
  "format": "docx",
  "version_number": 1,
  "include_appendices": true
}

// Response
{
  "export_id": "uuid",
  "status": "queued",
  "estimated_completion_seconds": 30
}
```

**Pagination (all list endpoints):**

Query parameters: `?page=1&limit=20`
- `page`: 1-indexed, default 1
- `limit`: default 20, max 100

Response envelope:
```json
{
  "data": [...],
  "pagination": {
    "page": 1,
    "limit": 20,
    "total_count": 150,
    "total_pages": 8
  }
}
```

Applies to: `GET /research/list`, `GET /research/{id}/activity`, `GET /research/{id}/comments`, `GET /research/{id}/chat/history`, `GET /billing/invoices`, `GET /notifications`

#### 7.1.3 Collaboration Endpoints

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

**Invite token rules (MVP):**
- Invite tokens are **random**, **single-use**, and stored only as **hashes** in `project_invites.token_hash`.
- Accepting an invite:
  - Validates token hash + `expires_at` + `status=pending`.
  - Creates/activates `team_members` row, sets invite `status=accepted`, sets `accepted_at`.
- Revoke/resend are allowed for `owner` only; `resend` generates a new token (revokes old token).

#### 7.1.4 Portfolio & Comparison Endpoints

```
GET    /api/v1/portfolio
POST   /api/v1/portfolio/compare
GET    /api/v1/portfolio/analytics
GET    /api/v1/portfolio/{id}
```

#### 7.1.5 AI Chat Assistant Endpoints

```
POST   /api/v1/research/{id}/chat
GET    /api/v1/research/{id}/chat/history
DELETE /api/v1/research/{id}/chat/history
```

**Chat Request:**
```json
{
  "message": "Explain the competitive advantage section",
  "context": {
    "section": "Competitive Analysis",
    "version": 1
  }
}
```

#### 7.1.6 Monitoring Endpoints

```
POST   /api/v1/research/{id}/monitoring/enable
GET    /api/v1/research/{id}/monitoring/alerts
PUT    /api/v1/research/{id}/monitoring/alerts/{alertId}/read
PUT    /api/v1/research/{id}/monitoring/preferences
DELETE /api/v1/research/{id}/monitoring/disable
```

#### 7.1.6.1 Notifications Endpoints (Optional MVP)

```
GET    /api/v1/notifications
PUT    /api/v1/notifications/{notificationId}/read
```

#### 7.1.7 Billing Endpoints

```
POST   /api/v1/billing/subscribe
PUT    /api/v1/billing/update
POST   /api/v1/billing/cancel
GET    /api/v1/billing/invoices
GET    /api/v1/billing/subscription
POST   /api/v1/billing/webhooks/stripe
```

**Stripe Webhook Security:**
- Verify `stripe-signature` header using `STRIPE_WEBHOOK_SECRET` env var
- Return 400 if signature is invalid or missing
- Store raw request body for signature verification (do not parse JSON first)
- Idempotency: check `stripe_events.stripe_event_id` before processing; skip if already processed
- Supported events: `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.payment_failed`

#### 7.1.8 Files & Uploads Endpoints (MVP)

```
POST   /api/v1/files/presign-upload        # returns S3 presigned URL + attachment_id
POST   /api/v1/files/complete-upload       # finalize metadata, optional checksum validation
GET    /api/v1/files/{attachmentId}        # metadata (authz enforced)
```

#### 7.1.9 Ops Endpoints (MVP)

```
GET    /api/v1/health
GET    /api/v1/ready
GET    /api/v1/metrics
```

### 7.2 WebSocket Endpoints

```
Socket.io path: /ws
Namespace /research/{id}/progress        # Real-time progress updates
Namespace /research/{id}/collaboration   # Live collaboration events
Namespace /notifications                 # User notifications
```

**WebSocket Authentication (MVP):**
- Client MUST pass JWT as Socket.io `auth.token` or query `token`
- Server validates JWT and checks project read capability on project namespaces
- Invalid/expired token: structured `connect_error` `{ "code": 4001, "message": "Unauthorized" }`
- Unauthorized project access: structured `connect_error` `{ "code": 4003, "message": "Forbidden" }`
- On token expiry during session: client must reconnect with fresh token
- Room naming: `research:{project_id}` for scoped broadcasts

**WebSocket Message Format:**
```json
{
  "type": "progress_update",
  "research_id": "res_abc123",
  "data": {
    "progress": 75,
    "current_stage": "Financial Modeling",
    "completed_sections": ["Market Analysis", "Technical Feasibility"]
  },
  "timestamp": "2024-01-15T10:30:00Z"
}
```

### 7.3 Data Exchange Formats

#### 7.3.1 Sub-Task Assignment (Internal)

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
  ],
  "dependencies": [],
  "estimated_duration_ms": 45000
}
```

#### 7.3.2 Agent Response (Internal)

```json
{
  "task_id": "ST-001",
  "agent": "market_intelligence_ai",
  "status": "completed",
  "execution_time_ms": 45000,
  "data": {
    "direct_competitors": [
      {
        "name": "Competitor A",
        "funding": "$10M",
        "market_share": "15%",
        "strengths": [...],
        "weaknesses": [...]
      }
    ],
    "indirect_competitors": [...],
    "market_gap": "...",
    "swot_analysis": {
      "strengths": [...],
      "weaknesses": [...],
      "opportunities": [...],
      "threats": [...]
    }
  },
  "markdown_report": "# Competitive Landscape Analysis\n\n...",
  "sources": [
    {
      "url": "https://example.com",
      "title": "Market Report 2024",
      "accessed_at": "2024-01-15T10:00:00Z"
    }
  ]
}
```

#### 7.3.4 Job Payloads (BullMQ) (Internal)

All jobs MUST be **idempotent**. Use `job_id` as idempotency key and store processing outcomes in DB (e.g., update `research_projects.status`, `research_tasks.status`).

**Default BullMQ Job Options (all queues):**
```typescript
{
  attempts: 3,
  backoff: {
    type: "exponential",
    delay: 5000  // 5s, 10s, 20s
  },
  removeOnComplete: { count: 1000 },
  removeOnFail: { count: 500 }  // Keep for DLQ review
}
```

**Queue-specific overrides:**
- `research:submissions`: `attempts: 2` (expensive LLM calls)
- `notifications:email`: `attempts: 5, delay: 2000`
- `pdf:generation`: `attempts: 3, delay: 10000`
- `retention-cleanup`: `attempts: 1` (idempotent, will retry next day)

```json
{
  "job_id": "uuid",
  "research_project_id": "uuid",
  "requested_by_user_id": "uuid",
  "attempt": 1,
  "trace_id": "uuid"
}
```

**Queue: `research:submissions`**
```json
{
  "job_id": "uuid",
  "research_project_id": "uuid"
}
```

**Queue: `research:tasks`**
```json
{
  "job_id": "uuid",
  "research_project_id": "uuid",
  "task_row_id": "uuid",
  "task_id": "ST-001",
  "assigned_agent": "market_intelligence_ai"
}
```

**Queue: `research:synthesis`**
```json
{
  "job_id": "uuid",
  "research_project_id": "uuid",
  "report_version_number": 1
}
```

**Queue: `pdf:generation`**
```json
{
  "job_id": "uuid",
  "research_project_id": "uuid",
  "report_version_id": "uuid"
}
```

**Queue: `embeddings:generate`**
```json
{
  "job_id": "uuid",
  "research_project_id": "uuid",
  "report_version_id": "uuid",
  "chunking": {
    "strategy": "section",
    "max_tokens": 1000,
    "overlap_tokens": 50
  }
}
```

**Queue: `monitoring:scrape`**
```json
{
  "job_id": "uuid",
  "research_project_id": "uuid",
  "monitoring_config_id": "uuid",
  "sources": [
    { "type": "competitor_website", "url": "https://competitor.com" },
    { "type": "news_keyword", "keyword": "industry term" }
  ]
}
```

**Queue: `retention-cleanup`**

*Supports two modes: per-user (immediate) or batch (scheduled).*

```json
// Mode 1: Per-user deletion (triggered by DELETE /users/me)
{
  "job_id": "uuid",
  "mode": "user",
  "user_id": "uuid",
  "hard_delete": false
}

// Mode 2: Batch cleanup (daily cron, one job per tier)
{
  "job_id": "uuid",
  "mode": "batch",
  "tier": "free",
  "batch_size": 100,
  "dry_run": false
}
```

**Processing logic:**
- `mode: "user"`: Process single user's data. If `hard_delete: false`, soft-delete and anonymize PII. If `hard_delete: true` (30 days later), permanently delete all data including S3 artifacts.
- `mode: "batch"`: Query expired `research_projects` by tier and `created_at`, process in batches.

#### 7.3.3 MRP Download Response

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

### 7.4 External API Interfaces

#### 7.4.1 LLM Provider APIs

**OpenAI API:**
- Endpoint: `https://api.openai.com/v1/chat/completions`
- Model: `gpt-4-turbo-preview`
- Format: JSON
- Rate Limiting: Per-tier limits
- Fallback: Anthropic Claude API, then Google Gemini API

**Anthropic API:**
- Endpoint: `https://api.anthropic.com/v1/messages`
- Model: `claude-3-opus-20240229`
- Format: JSON
- Rate Limiting: Per-tier limits

**Google Gemini API:**
- Endpoint: `https://generativelanguage.googleapis.com/v1beta/models`
- Model: `gemini-1.5-flash` (recommended default for cost) or `gemini-1.5-pro` (higher quality)
- Format: JSON
- Rate Limiting: Per-tier limits

#### 7.4.2 Data Source APIs

**Crunchbase API:**
- Endpoint: `https://api.crunchbase.com/v4`
- Authentication: API key
- Rate Limit: Varies by tier

**arXiv API:**
- Endpoint: `https://arxiv.org/api/query`
- Authentication: None required
- Rate Limit: 1 request/second

**Semantic Scholar API:**
- Endpoint: `https://api.semanticscholar.org/graph/v1`
- Authentication: API key
- Rate Limit: 100 requests/5 minutes

**USPTO Patent API:**
- Endpoint: `https://ped.uspto.gov/api`
- Authentication: None required
- Rate Limit: 10 requests/second

#### 7.4.3 Payment & Notification APIs

**Stripe API:**
- Endpoint: `https://api.stripe.com/v1`
- Authentication: Secret key
- Webhooks: Subscription events

**SendGrid API:**
- Endpoint: `https://api.sendgrid.com/v3`
- Authentication: API key
- Fallback: AWS SES

**Twilio API:**
- Endpoint: `https://api.twilio.com/2010-04-01`
- Authentication: Account SID + Auth Token

### 7.5 Error Response Format

All API errors return consistent JSON:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Human-readable description",
    "details": {
      "field": "email",
      "reason": "Invalid email format"
    }
  }
}
```

**Standard Error Codes:**
- `VALIDATION_ERROR` (400) - Invalid request body or parameters
- `UNAUTHORIZED` (401) - Missing or invalid authentication
- `FORBIDDEN` (403) - Authenticated but lacks permission
- `NOT_FOUND` (404) - Resource does not exist
- `CONFLICT` (409) - Duplicate resource (e.g., email already registered)
- `RATE_LIMITED` (429) - Too many requests
- `INTERNAL_ERROR` (500) - Unexpected server error
- `SERVICE_UNAVAILABLE` (503) - Temporary outage (e.g., LLM provider down)

---

## 8. Data & Storage Design

### 8.1 Database Schema

#### 8.1.1 PostgreSQL (Primary Relational Database)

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
  tier VARCHAR(50) NOT NULL, -- free, basic, premium, enterprise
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

**Notifications (Optional MVP)**
```sql
CREATE TABLE notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  type VARCHAR(100) NOT NULL, -- invite, report_ready, monitoring_alert, billing, system
  title VARCHAR(500) NOT NULL,
  body TEXT,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT NOW()
);
CREATE INDEX idx_notifications_user ON notifications(user_id);
CREATE INDEX idx_notifications_unread ON notifications(user_id, is_read);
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

#### 8.1.2 Redis (Caching & Queue)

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
retention-cleanup         # Daily retention enforcement (delete expired projects)
```

#### 8.1.3 Pinecone (Vector Database)

**Index Structure:**
```
Index Name: researchx-mrp-embeddings
Dimensions: 768 (Google Gemini text-embedding-004)
Metric: cosine

Metadata:
{
  "research_project_id": "uuid",
  "report_version_id": "uuid",
  "section_name": "string",
  "chunk_index": "integer",
  "pinecone_vector_id": "string"
}
```

**Purpose:** RAG for AI chat assistant

**Vector Cleanup on New Version:**
When a new report version is created:
1. Delete Pinecone vectors where `report_version_id = previous_version_id`
2. Delete corresponding `mrp_chunks` rows from PostgreSQL
3. Generate fresh embeddings for new version via `embeddings:generate` queue

This prevents stale context in RAG queries.

#### 8.1.4 AWS S3 (File Storage)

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

**Development Emulation (LocalStack):**
- Use LocalStack S3 in development to keep the same AWS SDK code path used in production.
- Keep endpoint-driven configuration so switching to real AWS is environment-only.

**LocalStack Dev Environment Variables:**
```bash
AWS_REGION=us-east-1
AWS_ACCESS_KEY_ID=test
AWS_SECRET_ACCESS_KEY=test
S3_BUCKET_NAME=researchx-dev-documents
AWS_ENDPOINT_URL=http://localhost:4566
S3_FORCE_PATH_STYLE=true
LOCALSTACK_AUTH_TOKEN=ls-... # required for current LocalStack image releases
```

**Switching to Production AWS:**
- Unset `AWS_ENDPOINT_URL`
- Set real AWS credentials and `S3_BUCKET_NAME`
- Set `S3_FORCE_PATH_STYLE=false` (or unset)

**Bootstrap & Runtime Notes:**
- LocalStack startup is handled in `docker-compose.yml` with `SERVICES=s3` and `PERSISTENCE=1`.
- Bucket bootstrap is handled via init hook script: `scripts/localstack/init/ready.d/10-create-s3-bucket.sh`.
- Keep a minimal staging smoke test against real AWS before release for parity-sensitive edge cases.

#### 8.1.5 Analytics & Logs (MVP)

**MVP Approach:** Use PostgreSQL + CloudWatch Logs instead of MongoDB.

- **API Logs:** CloudWatch Logs (structured JSON), retained 90 days
- **AI Usage Metrics:** PostgreSQL table `ai_usage_logs` (user_id, model, tokens, cost, created_at)
- **User Analytics:** PostgreSQL table or third-party analytics (e.g., Mixpanel, PostHog)
- **Research Analytics:** Derive from `research_projects`, `research_tasks` tables

*MongoDB can be added in Phase 2+ if advanced document analytics or time-series queries are needed.*

### 8.2 Data Flow Diagrams

To reduce duplication and contradictions, **canonical system flows are defined in Section 5**:
- **Research Generation Flow**: see **5.1**
- **Collaborative Editing Flow**: see **5.2**
- **Refinement Flow**: see **5.3**
- **AI Chat Assistant Flow**: see **5.4**

### 8.3 Data Management

#### 8.3.1 Backup Strategy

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
- Atlas continuous backup
- Point-in-time restore (72 hours)

#### 8.3.2 Data Retention Policy

| Data Type | Retention Period | Storage |
|-----------|------------------|---------|
| User accounts | Indefinite (until deleted) | PostgreSQL |
| Research projects (Free tier) | 7 days | PostgreSQL + S3 |
| Research projects (Basic) | 6 months | PostgreSQL + S3 |
| Research projects (Premium+) | 2 years | PostgreSQL + S3 |
| Activity logs | 1 year | PostgreSQL |
| API logs | 90 days | MongoDB |
| Chat history | Same as research project | PostgreSQL |
| Monitoring alerts | 1 year | PostgreSQL |

#### 8.3.3 Data Validation

**Input Validation:**
- Zod schemas for API requests
- SQL injection prevention (parameterized queries via Prisma)
- XSS prevention (input sanitization)
- File upload validation (type, size, malware scanning)

**Data Integrity:**
- Foreign key constraints
- Check constraints on scores (1-10 range)
- Unique constraints on email, project membership
- Transaction management for multi-step operations

---

## 9. Security, Privacy & Compliance

### 9.1 Authentication & Authorization

#### 9.1.1 Authentication Methods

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
- OAuth token storage in encrypted format
- Refresh token rotation on use

**Multi-Factor Authentication (MFA):**
- Optional for all tiers, required for Enterprise
- TOTP (Time-based One-Time Password) (Canonical)
- Email verification codes (optional)
- Hardware security keys (FIDO2/WebAuthn) (Phase 2+)
- SMS verification (Phase 2+)

#### 9.1.2 Authorization (RBAC)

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

#### 9.1.3 Session Management

**JWT Tokens:**
- Short-lived access tokens (1 hour)
- Refresh tokens (30 days expiry, stored in httpOnly cookie)
- Token rotation on refresh
- Blacklist revoked tokens in Redis

**Session Security:**
- HTTPS-only cookies
- SameSite cookie attributes (`Lax` default; `None` + `Secure` only if cross-site is required)
- Secure flag for production
- Session timeout (inactive after 30 minutes)

**Canonical Refresh Rotation Rules (MVP):**
- Refresh tokens are **stored as hashes** in `refresh_tokens` and rotated on every refresh.
- On refresh:
  - **Revoke** the presented refresh token (`revoked_at=now()`), issue a new refresh token in same `family_id`.
  - If a revoked token is presented again, revoke the whole family (sign-out everywhere).
- Access tokens are **not** stored server-side; revoke by exp + refresh family revocation.

**CSRF stance (SPA + httpOnly refresh cookie):**
- Use **Authorization: Bearer** for access tokens.
- Refresh endpoint uses httpOnly cookie + **double-submit CSRF token** (or SameSite if same-site only).

**CORS (MVP):**
- Allow only configured origins (no `*`), allow credentials for refresh cookie endpoints.

**Tier Change Handling:**
On subscription upgrade/downgrade (via Stripe webhook), revoke all refresh tokens in the user's family to force re-authentication and issue a fresh JWT with updated `tier` claim.

### 9.2 Data Protection

#### 9.2.1 Encryption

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

#### 9.2.2 Data Sanitization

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

### 9.3 Compliance

#### 9.3.1 GDPR Compliance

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

#### 9.3.2 SOC 2 Type II

**Target Timeline:** Within 12 months of launch

**Control Categories:**
1. **CC1 - Control Environment:** Security policies, code of conduct
2. **CC2 - Communication:** Security training, incident reporting
3. **CC3 - Risk Assessment:** Quarterly risk reviews
4. **CC6 - Logical Access:** Role-based access, MFA, audit logs
5. **CC7 - System Operations:** Change management, monitoring
6. **CC8 - Change Management:** Version control, testing procedures

### 9.4 Threat Modeling

#### 9.4.1 Threat Categories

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

#### 9.4.2 Security Monitoring

**Tools:**
- **AWS GuardDuty:** Threat detection
- **Datadog Security:** Anomaly detection
- **Sentry:** Error tracking with security context
- **AWS Secrets Manager:** Secrets management

**Alert Thresholds:**
- Failed login attempts: > 10 in 5 minutes
- Unusual API usage: 3x baseline
- Database access anomalies: Alert immediately
- Unauthorized file access: Alert immediately

### 9.5 Bias Mitigation & Explainable AI

#### 9.5.1 AI Bias Mitigation
- Diverse source selection: Ensure representation across perspectives
- Bias detection: Automated detection of biased language
- Fairness metrics: Monitor for demographic bias in recommendations
- Regular audits: Quarterly bias audits of AI models
- Human oversight: Expert review for sensitive domains

#### 9.5.2 Explainable AI Transparency
- Source attribution: Every AI-generated claim linked to source
- Confidence scores: Display AI confidence levels
- Reasoning display: Explain how AI reached conclusions
- Model versioning: Track which AI model version generated content
- User feedback loop: Allow users to flag inaccuracies

#### 9.5.3 Hallucination Control
- RAG-based generation: Ground responses in retrieved sources
- Fact verification: Cross-reference claims with multiple sources
- Citation requirements: Require citations for all factual claims
- Uncertainty indicators: Mark areas where AI is uncertain
- Human review option: Premium tier includes expert review

---

## 10. Performance & Scalability

### 10.1 Performance Metrics

#### 10.1.1 Target Metrics

| Metric | Target | Measurement Method |
|--------|--------|-------------------|
| **API Response Time (p95)** | < 500ms | Datadog APM |
| **PDF Generation Time** | < 5 minutes | Internal metrics |
| **Dashboard Load Time** | < 2 seconds | Lighthouse |
| **Time to Interactive (TTI)** | < 3 seconds | Web Vitals |
| **Database Query Time (p95)** | < 100ms | PostgreSQL logs |
| **Cache Hit Rate** | > 80% | Redis metrics |
| **WebSocket Latency** | < 100ms | Internal measurement |

#### 10.1.2 Performance Testing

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

### 10.2 Scalability Strategy

#### 10.2.1 Horizontal Scaling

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

#### 10.2.2 Vertical Scaling

**Database:**
- Start: db.r6g.large (2 vCPU, 16GB RAM)
- Scale to: db.r6g.4xlarge (16 vCPU, 128GB RAM) as needed

**Application:**
- ECS tasks: Start at 0.5 vCPU, 1GB RAM
- Scale to 4 vCPU, 16GB RAM for heavy workloads

#### 10.2.3 Caching Strategy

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

#### 10.2.4 Queue-Based Processing

**Research Generation:**
- Queue capacity: 1000 jobs
- Priority queue for Premium/Enterprise users
- Dead letter queue for failed jobs (manual review)
- Worker pool: Auto-scale 2-20 workers

**PDF Generation:**
- Separate queue with lower priority
- Batch processing for efficiency

### 10.3 Reliability & Fault Tolerance

#### 10.3.1 Redundancy

**Database:**
- Multi-AZ deployment (automatic failover < 60 seconds)
- Automated daily backups
- Point-in-time recovery (7 days)

**Application:**
- Multiple ECS tasks across AZs
- Stateless design (no session affinity required)
- Health checks every 30 seconds

**External Services:**
- LLM provider fallback (Gemini → Groq → OpenRouter, with circuit breaker)
- Email fallback (SendGrid → AWS SES)
- Multiple API keys per provider

#### 10.3.2 Failure Recovery

**Research Generation Failures:**
- Automatic retry (3 attempts with exponential backoff)
- Partial failure handling (complete available sections)
- User notification on failure
- Manual retry option

**Database Failover:**
- Automatic failover to replica
- Connection retry logic in application
- No data loss (synchronous replication)

**Service Degradation:**
- Graceful degradation for non-critical features
- Circuit breakers for external APIs
- Fallback to cached data when possible

---

## 11. Development Workflow & Best Practices

> **Note:** This section is intentionally concise. The goal is to keep the build guide small enough for AI-assisted development without losing critical implementation detail.

### 11.1 Development Environment Setup

#### 11.1.1 Local Development Stack

**Requirements:**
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

#### 11.1.2 Code Organization

**Project Structure:**
```
researchx/
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   ├── pages/
│   │   ├── hooks/
│   │   ├── store/
│   │   └── utils/
│   └── package.json
├── backend/
│   ├── src/
│   │   ├── modules/
│   │   │   ├── auth/
│   │   │   ├── research/
│   │   │   ├── ai/
│   │   │   └── ...
│   │   ├── common/
│   │   └── config/
│   ├── prisma/
│   └── package.json
├── workers/
│   ├── research-worker/
│   ├── pdf-worker/
│   └── monitoring-worker/
└── docker-compose.yml
```

### 11.2 CI/CD Pipeline

#### 11.2.1 Pipeline Stages

**GitHub Actions Workflow:**
1. **Lint and Typecheck:** ESLint, Prettier, TypeScript compilation
2. **Test Backend:** Unit tests, integration tests
3. **Test Frontend:** Component tests, unit tests
4. **E2E Tests:** Playwright end-to-end tests
5. **Build and Push:** Docker image build and push to ECR
6. **Deploy Staging:** Deploy to staging environment
7. **Deploy Production:** Deploy to production (with migrations)

#### 11.2.2 Deployment Strategy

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

### 11.3 Code Quality Standards

#### 11.3.1 TypeScript Standards
- Strict mode enabled
- No `any` types (use `unknown` when necessary)
- Explicit return types for public functions
- Comprehensive type coverage

#### 11.3.2 Testing Requirements
- **Unit Tests:** 80%+ code coverage
- **Integration Tests:** All API endpoints
- **E2E Tests:** Critical user flows
- **Performance Tests:** Before major releases

#### 11.3.3 Documentation Requirements
- Inline code comments for complex logic
- README files for each service
- API documentation (OpenAPI/Swagger)
- Architecture Decision Records (ADRs)

---

## 12. Validation & Testing Strategy

### 12.1 Testing Pyramid

#### 12.1.1 Unit Tests
- **Target:** 80%+ coverage
- **Scope:** Business logic, utilities, helper functions
- **Framework:** Jest (backend), Vitest (frontend)
- **Mocking:** External dependencies mocked

#### 12.1.2 Integration Tests
- **Scope:** API endpoints, database interactions, service-to-service communication
- **Framework:** Supertest (backend), Testing Library (frontend)
- **Environment:** Test database with fixtures

#### 12.1.3 E2E Tests
- **Critical Flows:**
  - User registration → Research submission → PDF download
  - Collaboration workflow
  - Refinement workflow
  - Payment and subscription flow
- **Framework:** Playwright
- **Environment:** Staging environment

#### 12.1.4 Performance Tests
- **Load Testing:** k6 scripts for API endpoints
- **Stress Testing:** Identify breaking points
- **Regression Testing:** Performance benchmarks

### 12.2 AI Model Evaluation

#### 12.2.1 Quality Metrics

| Metric | Target | Measurement |
|--------|--------|-------------|
| **Research Accuracy** | 90%+ | User feedback surveys (5-point scale) |
| **Citation Accuracy** | 95%+ | Automated validation (DOI lookup, URL checking) |
| **Coherence** | 85%+ | Human expert evaluation + automated contradiction detection |
| **Factuality** | 95%+ | Spot-checking against source documents |
| **Source Diversity** | 20+ | Automated counting of unique citations |

#### 12.2.2 Evaluation Process
- **Per Research Project:** Relevance score from user
- **Per Report Generation:** Citation validation
- **Per MRP:** Coherence evaluation
- **Random Sampling:** 10% of reports for factuality check

### 12.3 User Acceptance Testing

#### 12.3.1 Beta Testing Program
- Recruit 50 beta users
- Collect feedback on:
  - Research quality and relevance
  - User interface and experience
  - Feature completeness
  - Performance and reliability

#### 12.3.2 Feedback Collection
- In-app feedback forms
- User interviews
- Analytics tracking
- Support ticket analysis

---

## 13. Deployment & Operations

### 13.1 Infrastructure

#### 13.1.1 Cloud Provider: AWS

**Core Services:**
- **Compute:** ECS Fargate (serverless containers)
- **Database:** RDS PostgreSQL 15 (Multi-AZ)
- **Cache/Queue:** ElastiCache Redis
- **Object Storage:** S3 (with versioning)
- **CDN:** CloudFront
- **API Gateway:** AWS API Gateway
- **Monitoring:** CloudWatch + Datadog
- **Secrets:** AWS Secrets Manager

#### 13.1.2 Environment Configuration

**Staging Environment:**
- Production-like infrastructure (smaller scale)
- Real external API connections (sandbox/test mode)
- Automated integration tests run nightly
- Performance testing environment

**Production Environment:**
- Multi-AZ deployment (3 availability zones)
- Auto-scaling groups for ECS tasks
- Load balancers (Application Load Balancer)
- Database read replicas (2 replicas)
- CDN for static assets
- WAF (Web Application Firewall) protection

### 13.2 Monitoring & Observability

#### 13.2.1 Logging Strategy

**Log Levels:**
- **ERROR:** Exceptions, failures, security events
- **WARN:** Deprecations, slow queries, rate limiting
- **INFO:** Request/response, business events, state changes
- **DEBUG:** Detailed execution flow (dev/staging only)

**Log Aggregation:**
- **Application Logs:** CloudWatch Logs (optional export → OpenSearch)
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

#### 13.2.2 Monitoring & Alerting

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

### 13.3 Incident Response

#### 13.3.1 Incident Response Plan
- **Detection:** Automated + manual detection
- **Containment:** Immediate isolation of affected systems
- **Investigation:** Root cause analysis
- **Notification:** User notification within 72 hours (GDPR requirement)
- **Recovery:** System restoration and data recovery
- **Post-Incident Review:** Lessons learned and improvements

#### 13.3.2 Disaster Recovery
- **RTO (Recovery Time Objective):** < 4 hours
- **RPO (Recovery Point Objective):** < 1 hour
- **Backup Strategy:** Daily automated backups
- **Failover Procedures:** Documented and tested quarterly

---

## 14. Appendices

### 14.1 Glossary

| Term | Definition |
|------|------------|
| **MRP** | Master Research PDF - Final comprehensive research report |
| **PRP** | Pre-Production Research PDF - Unpolished assembly of sub-reports |
| **AI Agent** | Specialized AI system focused on one research domain |
| **Sub-Task** | Individual research task assigned to an AI agent |
| **Refinement** | User request to expand or modify specific research sections |
| **OSINT** | Open-Source Intelligence - Publicly available information |
| **RAG** | Retrieval-Augmented Generation - AI technique that retrieves relevant information before generating responses |
| **RBAC** | Role-Based Access Control |
| **JWT** | JSON Web Token |
| **OAuth** | Open Authorization |
| **GDPR** | General Data Protection Regulation |
| **SOC 2** | System and Organization Controls 2 |

### 14.2 Acronyms

- **PDR:** Preliminary Design Review
- **PRD:** Product Requirements Document
- **API:** Application Programming Interface
- **REST:** Representational State Transfer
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
- **TAM:** Total Addressable Market
- **SAM:** Serviceable Addressable Market
- **SOM:** Serviceable Obtainable Market

### 14.3 Requirements Traceability Matrix

| Requirement ID | Requirement | Design Section | Test Section | Status |
|----------------|-------------|----------------|--------------|--------|
| FR-001 | User registration | Section 3.2.1 | Unit Tests | ✅ Defined |
| FR-002 | Subscription management | Section 3.2.3 | Integration Tests | ✅ Defined |
| FR-005 | Project Manager AI | Section 3.1.1 | Integration Tests | ✅ Defined |
| FR-015 | Integration AI | Section 3.1.3 | Integration Tests | ✅ Defined |
| FR-017 | Refinement system | Section 3.1 | Integration Tests | ✅ Defined |
| FR-019 | Collaboration | Section 3.4 | E2E Tests | ✅ Defined |
| NFR-001 | PDF generation < 5 min | Section 10.1.1 | Load Tests | ✅ Defined |
| NFR-002 | API response < 500ms | Section 10.1.1 | Performance Tests | ✅ Defined |
| NFR-006 | 99.5% uptime | Section 10.3.1 | Availability Tests | ✅ Defined |
| NFR-007 | Encryption | Section 9.2.1 | Security Tests | ✅ Defined |
| NFR-010 | GDPR compliance | Section 9.3.1 | Compliance Audit | ✅ Defined |

### 14.4 Component Verification Checklist

#### 14.4.1 Research Orchestration Components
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

#### 14.4.2 User Management Components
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

#### 14.4.3 Report Generation Components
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

#### 14.4.4 Data Layer Components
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

### 14.5 References

1. **ResearchX PDR Document** - `ResearchX_PDR.md`
2. **ResearchX PRD Document** - `ResearchX-PRD.md`
3. **OpenAI API Documentation** - `https://platform.openai.com/docs`
4. **Anthropic API Documentation** - `https://docs.anthropic.com`
5. **NestJS Documentation** - `https://docs.nestjs.com`
6. **React Documentation** - `https://react.dev`
7. **AWS Well-Architected Framework** - `https://aws.amazon.com/architecture/well-architected/`
8. **GDPR Compliance Guide** - `https://gdpr.eu`
9. **Prisma Documentation** - `https://www.prisma.io/docs`
10. **BullMQ Documentation** - `https://docs.bullmq.io`

---

*This guide serves as the primary reference for AI-assisted development of the ResearchX platform. For questions or clarifications, refer to the source documents (PDR and PRD) or contact the development team.*