# ResearchX System Components

**Version:** 1.0  
**Purpose:** Integration-ready component breakdown for AI-assisted development  
**Last Updated:** December 2025
**Status:** Architecture Definition

---

## Component Overview

This document decomposes the ResearchX system into integration-ready components organized by feature group. Each component includes purpose, layer, interfaces, dependencies, and priority information to enable parallel development and clear integration contracts.

### Component Organization

Components are grouped into 9 feature areas:
1. **Auth & Identity** - User authentication, authorization, and session management
2. **Research Orchestration** - AI-powered research generation pipeline (includes Portfolio)
3. **Reports & Versioning** - Report generation, export, and version control
4. **Collaboration** - Team management, comments, and activity tracking
5. **Chat (RAG)** - AI-powered Q&A with vector search
6. **Monitoring & Alerts** - Live market tracking and notifications
7. **Billing & Subscriptions** - Stripe integration and tier enforcement
8. **Admin & Ops** - Health checks, metrics, and system management
9. **Frontend Pages/Components** - React SPA pages and UI components

---

## 1. Auth & Identity

### 1.1 User Registration & Login

| Component | Purpose | Layer | API Routes | DB Tables | Queues | Dependencies | Phase | Priority |
|-----------|---------|-------|------------|-----------|--------|--------------|-------|----------|
| **User Registration Service** | Handle new user sign-ups with email verification | Backend | `POST /api/v1/auth/register`<br>`POST /api/v1/auth/verify-email`<br>`POST /api/v1/auth/resend-verification` | `users`<br>`email_verification_tokens` | `notifications:email` | Database Schema | MVP | P0 |
| **Login Service** | Authenticate users and issue JWT tokens | Backend | `POST /api/v1/auth/login`<br>`GET /api/v1/auth/me` | `users`<br>`refresh_tokens` | None | User Registration Service | MVP | P0 |
| **OAuth Integration** | Google & GitHub OAuth 2.0 login | Backend | `POST /api/v1/auth/oauth/{provider}` | `users`<br>`oauth_accounts` | None | User Registration Service | MVP | P0 |
| **Password Management** | Password reset and change functionality | Backend | `POST /api/v1/auth/forgot-password`<br>`POST /api/v1/auth/reset-password`<br>`PUT /api/v1/auth/password` | `users`<br>`password_reset_tokens` | `notifications:email` | Login Service | MVP | P0 |

**Dependencies:**
- All components require: Database Schema (Prisma), Shared Types, JWT configuration
- OAuth requires: Passport.js setup, Google/GitHub app credentials

**Key Interfaces:**
- JWT structure: `{ sub, email, tier, iat, exp, refresh_token_id }`
- Password: bcrypt with cost factor 12, min 12 characters
- Rate limiting: 
  - Login: 5 attempts per 15 minutes
  - Registration: 3 requests per hour per IP
  - Password reset: 5 requests per hour per email
  - Resend verification: 1 request per 60 seconds per email

---

### 1.2 Session & Token Management

| Component | Purpose | Layer | API Routes | DB Tables | Queues | Dependencies | Phase | Priority |
|-----------|---------|-------|------------|-----------|--------|--------------|-------|----------|
| **Refresh Token Service** | JWT refresh token rotation with family tracking | Backend | `POST /api/v1/auth/refresh`<br>`POST /api/v1/auth/logout` | `refresh_tokens` | None | Login Service | MVP | P0 |
| **Session Management** | User session tracking and revocation | Backend | Internal middleware | `refresh_tokens`<br>`activity_log` | None | Refresh Token Service | MVP | P0 |

**Token Security:**
- Access token: 1 hour expiry
- Refresh token: 30 days expiry, httpOnly cookie
- Family-based revocation on compromise detection
- Redis blacklist for immediate revocation
- TLS 1.3 required for all API endpoints
- Audit logging for authentication events (stored in `activity_log`)

---

### 1.3 Authorization & RBAC

| Component | Purpose | Layer | API Routes | DB Tables | Queues | Dependencies | Phase | Priority |
|-----------|---------|-------|------------|-----------|--------|--------------|-------|----------|
| **RBAC Middleware** | Project-level permission checking | Backend | N/A (middleware) | `team_members` | None | Login Service | MVP | P0 |
| **Tier Enforcement Middleware** | Subscription tier limit enforcement | Backend | N/A (middleware) | `subscriptions` | None | Login Service, Billing Service | MVP | P1 |

**RBAC Roles:**
- `owner`: Full control (read, write, delete, invite, billing)
- `editor`: Read, write, invite (viewer/commenter only), request refinements
- `viewer`: Read-only, download PDF
- `commenter`: Read + add comments, no edits

---

### 1.4 User Account Management

| Component | Purpose | Layer | API Routes | DB Tables | Queues | Dependencies | Phase | Priority |
|-----------|---------|-------|------------|-----------|--------|--------------|-------|----------|
| **Account Deletion Service** | User account deletion with retention policy | Backend | `DELETE /api/v1/users/me` | `users` | `retention:cleanup` | Session Management | MVP | P1 |
| **MFA Service** | TOTP-based two-factor authentication | Backend | `POST /api/v1/auth/mfa/enable`<br>`POST /api/v1/auth/mfa/verify`<br>`POST /api/v1/auth/mfa/disable` | `mfa_factors`<br>`mfa_recovery_codes` | None | Login Service | Later | P2 |

---

## 2. Research Orchestration

### 2.1 Research Submission & Intake

| Component | Purpose | Layer | API Routes | DB Tables | Queues | Dependencies | Phase | Priority |
|-----------|---------|-------|------------|-----------|--------|--------------|-------|----------|
| **Research Submission Handler** | Validate and queue new research projects | Backend | `POST /api/v1/research/submit` | `research_projects`<br>`attachments` | `research:submissions` | RBAC Middleware, Tier Enforcement, File Upload Service | MVP | P0 |
| **Research Query Service** | Retrieve project list and details | Backend | `GET /api/v1/research/list`<br>`GET /api/v1/research/{id}`<br>`GET /api/v1/research/{id}/status` | `research_projects`<br>`research_tasks`<br>`benchmark_scores` | None | RBAC Middleware | MVP | P0 |
| **Research Deletion Service** | Delete research projects and cleanup artifacts | Backend | `DELETE /api/v1/research/{id}` | `research_projects` | `retention:cleanup` | RBAC Middleware | MVP | P1 |

**Input Validation:**
- Title: max 500 chars
- Description: min 200 words
- Industry: required enum
- Target locations: array of strings

**Performance Target:**
- API response time: p95 < 500ms

---

### 2.2 AI Orchestration Core

| Component | Purpose | Layer | API Routes | DB Tables | Queues | Dependencies | Phase | Priority |
|-----------|---------|-------|------------|-----------|--------|--------------|-------|----------|
| **Project Manager AI Service** | Decompose idea into specialized sub-tasks | Worker | Internal | `research_tasks` | `research:submissions` (consumer)<br>`research:tasks` (producer) | LLM Adapter, Research Submission Handler | MVP | P0 |
| **Expert AI Agent Framework** | Base class and execution engine for domain agents | Worker | Internal | `research_tasks` | `research:tasks` (consumer) | LLM Adapter, Project Manager AI | MVP | P0 |
| **Market Intelligence AI** | Competitive analysis and market sizing | Worker | Internal | `research_tasks` | `research:tasks` | Expert AI Agent Framework | MVP | P0 |
| **Consumer Psychology AI** | Target audience and behavior analysis | Worker | Internal | `research_tasks` | `research:tasks` | Expert AI Agent Framework | MVP | P0 |
| **Engineering AI** | Tech stack and architecture recommendations | Worker | Internal | `research_tasks` | `research:tasks` | Expert AI Agent Framework | MVP | P0 |
| **Legal/Policy AI** | Regulatory and compliance analysis | Worker | Internal | `research_tasks` | `research:tasks` | Expert AI Agent Framework | MVP | P0 |
| **Finance AI** | Financial modeling and projections | Worker | Internal | `research_tasks` | `research:tasks` | Expert AI Agent Framework | MVP | P0 |
| **Marketing AI** | Go-to-market strategy and channels | Worker | Internal | `research_tasks` | `research:tasks` | Expert AI Agent Framework | MVP | P0 |
| **Risk Analysis AI** | Risk identification and mitigation | Worker | Internal | `research_tasks` | `research:tasks` | Expert AI Agent Framework | MVP | P0 |
| **OSINT AI** | Open-source intelligence gathering | Worker | Internal | `research_tasks` | `research:tasks` | Expert AI Agent Framework | MVP (Premium+) | P1 |

**Agent Execution Pattern:**
- Parallel execution when no dependencies
- Structured JSON + Markdown output
- Source citation required
- Error handling with retry logic

---

### 2.3 Integration & Synthesis

| Component | Purpose | Layer | API Routes | DB Tables | Queues | Dependencies | Phase | Priority |
|-----------|---------|-------|------------|-----------|--------|--------------|-------|----------|
| **Integration AI Service** | Synthesize agent outputs into coherent report and calculate benchmark scores | Worker | Internal | `report_versions`<br>`benchmark_scores` | `research:synthesis` (consumer)<br>`pdf:generation` (producer) | Expert AI Agents, LLM Adapter | MVP | P0 |
| **LLM Adapter Service** | Provider-agnostic LLM interface with fallback | Backend/Worker | Internal | None | None | None (foundation) | MVP | P0 |

**Integration AI Responsibilities:**
- Synthesize all agent outputs into coherent MRP
- Generate executive summary and action plan
- Calculate 5-dimensional benchmark scores (inline, synchronous—not a separate queue)
- Ensure cross-references and narrative coherence
- Produce structured content for Template Engine

**LLM Fallback Chain:**
1. OpenAI GPT-4 (primary)
2. Anthropic Claude 3 Opus (fallback)
3. Google Gemini 1.5 Pro (fallback-2, cost saver)

---

### 2.4 Refinement System

| Component | Purpose | Layer | API Routes | DB Tables | Queues | Dependencies | Phase | Priority |
|-----------|---------|-------|------------|-----------|--------|--------------|-------|----------|
| **Refinement Handler** | Process section-specific refinement requests | Backend | `POST /api/v1/research/{id}/refine` | `research_projects`<br>`report_versions` | `research:refinements` | RBAC Middleware (editor+) | MVP | P0 |
| **Refinement Worker** | Execute delta updates for specific sections | Worker | Internal | `research_tasks`<br>`report_versions` | `research:refinements` (consumer)<br>`pdf:generation` (producer) | Expert AI Agents, Integration AI | MVP | P0 |

**Refinement Rules:**
- Editors can request refinements
- Viewers cannot request refinements
- Creates new version with parent tracking

**Dependency Chain:**
- Refinement Handler produces jobs to `research:refinements` queue
- Refinement Worker consumes from queue and depends on Expert AI Agents and Integration AI
- The dependency on Integration AI is indirect (via queue and worker)

---

### 2.5 Progress & Status

| Component | Purpose | Layer | API Routes | DB Tables | Queues | Dependencies | Phase | Priority |
|-----------|---------|-------|------------|-----------|--------|--------------|-------|----------|
| **WebSocket Progress Service** | Real-time progress updates via WebSocket | Backend | `WS /ws/research/{id}/progress` | `research_projects`<br>`research_tasks` | None (WebSocket) | RBAC Middleware, Socket.io | MVP | P0 |
| **Status Aggregator** | Calculate overall progress from task statuses | Backend | Internal | `research_projects`<br>`research_tasks` | None | Research Query Service | MVP | P0 |

**WebSocket Authentication:**
- JWT passed as query parameter
- Room per project: `research:{project_id}`
- Close on token expiry (code 4001)

---

### 2.6 Portfolio Management

| Component | Purpose | Layer | API Routes | DB Tables | Queues | Dependencies | Phase | Priority |
|-----------|---------|-------|------------|-----------|--------|--------------|-------|----------|
| **Portfolio Query Service** | List and retrieve portfolio projects with filtering | Backend | `GET /api/v1/portfolio`<br>`GET /api/v1/portfolio/{id}` | `research_projects`<br>`benchmark_scores` | None | RBAC Middleware | Later | P2 |
| **Portfolio Comparison Service** | Compare multiple research projects side-by-side | Backend | `POST /api/v1/portfolio/compare` | `research_projects`<br>`benchmark_scores` | None | RBAC Middleware | Later | P2 |
| **Portfolio Analytics Service** | Generate portfolio-level analytics and insights | Backend | `GET /api/v1/portfolio/analytics` | `research_projects`<br>`benchmark_scores` | None | RBAC Middleware | Later | P2 |

**Portfolio Features:**
- Multi-project portfolio view with tags and status tracking
- Side-by-side comparison (2-5 projects)
- Comparison matrices and visualizations
- Portfolio analytics dashboard
- "Best Idea" recommendation engine

**Performance Target:**
- API response time: p95 < 500ms

---

## 3. Reports & Versioning

### 3.1 Report Generation

| Component | Purpose | Layer | API Routes | DB Tables | Queues | Dependencies | Phase | Priority |
|-----------|---------|-------|------------|-----------|--------|--------------|-------|----------|
| **Template Engine Service** | Handlebars-based MRP template rendering | Backend/Worker | Internal | None | None | Integration AI | MVP | P0 |
| **PDF Generation Worker** | HTML to PDF conversion with Puppeteer | Worker | Internal | `attachments`<br>`report_versions` | `pdf:generation` (consumer) | Template Engine, S3 Upload Service | MVP | P0 |
| **Report Download Handler** | Generate presigned URLs for report downloads | Backend | `GET /api/v1/research/{id}/download` | `attachments`<br>`report_versions` | None | RBAC Middleware, S3 Service | MVP | P0 |

**PDF Generation:**
- Target: < 5 minutes for typical projects
- Professional styling with charts/graphs
- Table of contents with page numbers
- Source citations in bibliography

---

### 3.2 Export System

| Component | Purpose | Layer | API Routes | DB Tables | Queues | Dependencies | Phase | Priority |
|-----------|---------|-------|------------|-----------|--------|--------------|-------|----------|
| **Export Handler** | Queue export jobs for DOCX, Markdown, HTML | Backend | `POST /api/v1/research/{id}/export` | `attachments` | `exports:generation` | RBAC Middleware | MVP | P1 |
| **Export Worker** | Generate DOCX and Markdown exports | Worker | Internal | `attachments` | `exports:generation` (consumer) | Template Engine, S3 Upload | MVP | P1 |

**Export Formats:**
- PDF (default, via PDF worker)
- DOCX (Microsoft Word)
- HTML (standalone web page)
- Markdown (plain text with formatting)

---

### 3.3 Version Control

| Component | Purpose | Layer | API Routes | DB Tables | Queues | Dependencies | Phase | Priority |
|-----------|---------|-------|------------|-----------|--------|--------------|-------|----------|
| **Version History Service** | Track and retrieve report versions | Backend | `GET /api/v1/research/{id}/versions` | `report_versions` | None | RBAC Middleware | MVP | P0 |
| **Rollback Service** | Restore previous report versions | Backend | `POST /api/v1/research/{id}/rollback` | `report_versions`<br>`research_projects` | `embeddings:generate` | RBAC Middleware (owner only) | MVP | P1 |

**Version Tracking:**
- Immutable version history
- Parent version tracking
- Automatic version increment on refinement

---

### 3.4 White-Label Templates

| Component | Purpose | Layer | API Routes | DB Tables | Queues | Dependencies | Phase | Priority |
|-----------|---------|-------|------------|-----------|--------|--------------|-------|----------|
| **Branding Service** | Custom logo, colors, and templates | Backend | `GET /api/v1/branding`<br>`PUT /api/v1/branding` | `branding_settings`<br>`report_templates` | None | RBAC Middleware (owner only) | Later | P2 |

---

## 4. Collaboration

### 4.1 Team Management

| Component | Purpose | Layer | API Routes | DB Tables | Queues | Dependencies | Phase | Priority |
|-----------|---------|-------|------------|-----------|--------|--------------|-------|----------|
| **Invite Service** | Send and manage project invitations | Backend | `POST /api/v1/research/{id}/invite`<br>`POST /api/v1/research/{id}/invites/{inviteId}/revoke`<br>`POST /api/v1/research/{id}/invites/{inviteId}/resend` | `project_invites` | `notifications:email` | RBAC Middleware (owner/editor) | MVP | P1 |
| **Invite Acceptance Service** | Accept invitations and create team members | Backend | `POST /api/v1/research/invites/accept` | `project_invites`<br>`team_members` | None | Auth Service | MVP | P1 |
| **Team Member Service** | Manage team members and roles | Backend | `GET /api/v1/research/{id}/members`<br>`PUT /api/v1/research/{id}/members/{userId}/role`<br>`DELETE /api/v1/research/{id}/members/{userId}` | `team_members` | None | RBAC Middleware (owner only for role changes) | MVP | P1 |

**Invite Security:**
- Random single-use tokens
- Stored as hashes only
- 7-day expiration
- Revocation support

---

### 4.2 Comments System

| Component | Purpose | Layer | API Routes | DB Tables | Queues | Dependencies | Phase | Priority |
|-----------|---------|-------|------------|-----------|--------|--------------|-------|----------|
| **Comment Service** | Add, edit, delete comments with threading | Backend | `POST /api/v1/research/{id}/comments`<br>`GET /api/v1/research/{id}/comments`<br>`PUT /api/v1/research/{id}/comments/{commentId}`<br>`DELETE /api/v1/research/{id}/comments/{commentId}` | `comments` | None (WebSocket for realtime) | RBAC Middleware (commenter+) | MVP | P1 |
| **WebSocket Collaboration Service** | Broadcast comment events in real-time | Backend | `WS /ws/research/{id}/collaboration` | `comments` | None | Socket.io, RBAC Middleware | MVP | P1 |

**Comment Features:**
- Section-specific comments
- Threading support via `parent_comment_id`
- Resolve/unresolve status
- Soft delete (deleted_at)
- @mentions trigger notifications

---

### 4.3 Activity Tracking

| Component | Purpose | Layer | API Routes | DB Tables | Queues | Dependencies | Phase | Priority |
|-----------|---------|-------|------------|-----------|--------|--------------|-------|----------|
| **Activity Logger** | Record all project actions | Backend | Internal middleware | `activity_log` | None | RBAC Middleware | MVP | P1 |
| **Activity Feed Service** | Retrieve paginated activity history | Backend | `GET /api/v1/research/{id}/activity` | `activity_log` | None | RBAC Middleware | MVP | P1 |

**Tracked Actions:**
- Project created, refined, deleted
- Comments added/edited/deleted
- Members invited/joined/removed
- Role changes
- Report downloads/exports

---

## 5. Chat (RAG)

### 5.1 Vector Search & Embeddings

| Component | Purpose | Layer | API Routes | DB Tables | Queues | Dependencies | Phase | Priority |
|-----------|---------|-------|------------|-----------|--------|--------------|-------|----------|
| **Embedding Generation Worker** | Chunk and embed report content for RAG | Worker | Internal | `mrp_chunks` | `embeddings:generate` (consumer) | Pinecone Service, OpenAI Embeddings | MVP | P1 |
| **Pinecone Service** | Vector database CRUD operations | Backend/Worker | Internal | None | None | None (foundation) | MVP | P1 |

**Chunking Strategy:**
- Section-based chunking
- Max 1000 tokens per chunk
- 50 token overlap
- Metadata: section_name, chunk_index

**Embeddings:**
- OpenAI `text-embedding-3-small` (1536 dims)
- Cosine similarity metric
- Clean up old vectors on new version

---

### 5.2 Chat Assistant

| Component | Purpose | Layer | API Routes | DB Tables | Queues | Dependencies | Phase | Priority |
|-----------|---------|-------|------------|-----------|--------|--------------|-------|----------|
| **Chat Service** | RAG-powered Q&A about research reports | Backend | `POST /api/v1/research/{id}/chat`<br>`GET /api/v1/research/{id}/chat/history`<br>`DELETE /api/v1/research/{id}/chat/history` | `chat_messages`<br>`mrp_chunks` | None | RBAC Middleware, Pinecone Service, LLM Adapter, Tier Enforcement | MVP | P1 |

**RAG Pipeline:**
1. Embed user question
2. Query Pinecone (top-k=3-5, cosine similarity)
3. Construct prompt with retrieved context
4. Generate response with GPT-4 (temperature 0.3)
5. Return response with source citations

**Chat Export:**
- Export chat history as supplementary Markdown/PDF document
- Included in export options alongside main report

**Chat Limits:**
- Free: 50 messages/project
- Basic: 500 messages/project
- Premium: 5,000 messages/project
- Enterprise: Unlimited

**Performance Target:**
- API response time: p95 < 500ms

---

## 6. Monitoring & Alerts

### 6.1 Monitoring Configuration

| Component | Purpose | Layer | API Routes | DB Tables | Queues | Dependencies | Phase | Priority |
|-----------|---------|-------|------------|-----------|--------|--------------|-------|----------|
| **Monitoring Config Service** | Enable/disable and configure monitoring | Backend | `POST /api/v1/research/{id}/monitoring/enable`<br>`PUT /api/v1/research/{id}/monitoring/preferences`<br>`DELETE /api/v1/research/{id}/monitoring/disable` | `monitoring_configs` | None | RBAC Middleware (owner/editor), Tier Enforcement (Premium+) | MVP | P1 |

**Configuration Options:**
- Competitor tracking (websites, funding, products)
- Keyword monitoring (news, social media)
- Regulatory change tracking (by jurisdiction)
- Alert thresholds and delivery preferences

---

### 6.2 Scraping & Detection

| Component | Purpose | Layer | API Routes | DB Tables | Queues | Dependencies | Phase | Priority |
|-----------|---------|-------|------------|-----------|--------|--------------|-------|----------|
| **Web Scraper Worker** | Scrape competitor sites and news sources | Worker | Internal | `monitoring_alerts` | `monitoring:scrape` (consumer) | Playwright/Cheerio, Monitoring Config | MVP | P1 |
| **Alert Detection Service** | Analyze scraped data and generate alerts | Worker | Internal | `monitoring_alerts`<br>`notifications` | `monitoring:scrape`<br>`notifications:email` (producer) | Web Scraper, LLM Adapter | MVP | P1 |

**Scraping Tools:**
- Playwright for dynamic sites
- Cheerio for static HTML
- Respect robots.txt
- Rate limiting per domain

---

### 6.3 Alert Management

| Component | Purpose | Layer | API Routes | DB Tables | Queues | Dependencies | Phase | Priority |
|-----------|---------|-------|------------|-----------|--------|--------------|-------|----------|
| **Alert Query Service** | Retrieve and mark alerts as read | Backend | `GET /api/v1/research/{id}/monitoring/alerts`<br>`PUT /api/v1/research/{id}/monitoring/alerts/{alertId}/read` | `monitoring_alerts` | None | RBAC Middleware | MVP | P1 |
| **Weekly Digest Worker** | Generate and send weekly alert summaries | Worker | Internal | `monitoring_alerts` | `digests:weekly` (consumer)<br>`notifications:email` (producer) | Alert Query Service, Email Service | MVP | P2 |

**Alert Severities:**
- `low`: Informational updates
- `medium`: Notable changes
- `high`: Significant events (competitor funding, product launch)
- `critical`: Urgent threats (regulatory changes, major competitor moves)

---

## 7. Billing & Subscriptions

### 7.1 Stripe Integration

| Component | Purpose | Layer | API Routes | DB Tables | Queues | Dependencies | Phase | Priority |
|-----------|---------|-------|------------|-----------|--------|--------------|-------|----------|
| **Subscription Management Service** | Create, update, cancel Stripe subscriptions | Backend | `POST /api/v1/billing/subscribe`<br>`PUT /api/v1/billing/update`<br>`POST /api/v1/billing/cancel`<br>`GET /api/v1/billing/subscription`<br>`GET /api/v1/billing/invoices` | `subscriptions` | None | Auth Service | MVP | P1 |
| **Stripe Webhook Handler** | Process subscription lifecycle events | Backend | `POST /api/v1/billing/webhooks/stripe` | `subscriptions`<br>`stripe_events`<br>`refresh_tokens` | None | None | MVP | P1 |

**Webhook Events:**
- `checkout.session.completed`: Create subscription
- `customer.subscription.updated`: Update tier/status
- `customer.subscription.deleted`: Cancel subscription
- `invoice.payment_failed`: Handle payment failures

**Idempotency:**
- Check `stripe_events.stripe_event_id` before processing
- Store raw payload for debugging
- Verify webhook signature

---

### 7.2 Tier Enforcement

| Component | Purpose | Layer | API Routes | DB Tables | Queues | Dependencies | Phase | Priority |
|-----------|---------|-------|------------|-----------|--------|--------------|-------|----------|
| **Usage Limit Tracker** | Track and enforce tier limits | Backend | Internal middleware | `subscriptions`<br>`research_projects`<br>`chat_messages` | None | Tier Enforcement Middleware | MVP | P1 |
| **Retention Enforcement Worker** | Delete expired projects per tier policy | Worker | Internal | `research_projects`<br>`attachments`<br>`mrp_chunks` | `retention:cleanup` (consumer) | S3 Service, Pinecone Service | MVP | P1 |

**Tier Limits:**
| Tier | Researches/Month | Retention | Chat Messages/Project | Monitoring |
|------|------------------|-----------|----------------------|------------|
| Free | 1 | 7 days | 50 | No |
| Basic | 5 | 6 months | 500 | No |
| Premium | Unlimited | 2 years | 5,000 | Yes |
| Enterprise | Custom | Custom | Unlimited | Yes |

**Retention Policy:**
- Automatic deletion per tier policy (enforced by Retention Enforcement Worker)
- Free: 7 days after creation
- Basic: 6 months after creation
- Premium: 2 years after creation
- Enterprise: Configurable retention period

---

## 8. Admin & Ops

### 8.1 Health & Monitoring

| Component | Purpose | Layer | API Routes | DB Tables | Queues | Dependencies | Phase | Priority |
|-----------|---------|-------|------------|-----------|--------|--------------|-------|----------|
| **Health Check Service** | Liveness and readiness probes | Backend | `GET /api/v1/health`<br>`GET /api/v1/ready` | None | None | None | MVP | P0 |
| **Metrics Service** | Prometheus-compatible metrics | Backend | `GET /api/v1/metrics` | None | None | None | MVP | P1 |

**Health Checks:**
- `/health`: Simple 200 OK (liveness)
- `/ready`: Check DB, Redis, external APIs (readiness)

---

### 8.2 AI Usage Tracking

| Component | Purpose | Layer | API Routes | DB Tables | Queues | Dependencies | Phase | Priority |
|-----------|---------|-------|------------|-----------|--------|--------------|-------|----------|
| **AI Usage Logger** | Track LLM API calls, tokens, and costs | Backend/Worker | Internal | `ai_usage_logs` | None | LLM Adapter | MVP | P1 |

**Usage Tracking:**
- Records: user_id, model, tokens (prompt + completion), cost, created_at
- Integrated into LLM Adapter (logs after each call)
- Used for: billing reconciliation, cost monitoring, quota enforcement

---

### 8.3 File Management

| Component | Purpose | Layer | API Routes | DB Tables | Queues | Dependencies | Phase | Priority |
|-----------|---------|-------|------------|-----------|--------|--------------|-------|----------|
| **File Upload Service** | S3 presigned URL generation | Backend | `POST /api/v1/files/presign-upload`<br>`POST /api/v1/files/complete-upload`<br>`GET /api/v1/files/{attachmentId}` | `attachments` | None | RBAC Middleware, S3 Service | MVP | P0 |
| **S3 Service** | AWS S3 client wrapper | Backend/Worker | Internal | None | None | None (foundation) | MVP | P0 |

**Upload Flow:**
1. Client requests presigned URL
2. Client uploads directly to S3
3. Client confirms upload completion
4. Server validates and creates attachment record

---

### 8.4 Notifications

| Component | Purpose | Layer | API Routes | DB Tables | Queues | Dependencies | Phase | Priority |
|-----------|---------|-------|------------|-----------|--------|--------------|-------|----------|
| **Email Service** | SendGrid/SES email delivery | Backend/Worker | Internal | None | `notifications:email` (consumer) | None | MVP | P0 |
| **Notification Service** | In-app notification management | Backend | `GET /api/v1/notifications`<br>`PUT /api/v1/notifications/{notificationId}/read` | `notifications` | None | Auth Service | MVP (Optional) | P2 |
| **WebSocket Notification Service** | Real-time notification delivery | Backend | `WS /ws/notifications` | `notifications` | None | Socket.io, Auth Service | MVP (Optional) | P2 |

**Email Types:**
- Welcome/verification emails
- Password reset
- Team invitations
- Report ready notifications
- Monitoring alerts
- Billing updates

---

### 8.5 Job Queue Management

| Component | Purpose | Layer | API Routes | DB Tables | Queues | Dependencies | Phase | Priority |
|-----------|---------|-------|------------|-----------|--------|--------------|-------|----------|
| **BullMQ Service** | Job queue initialization and management | Backend/Worker | Internal | None | All queues | Redis | MVP | P0 |
| **Admin Job Control** | Retry failed jobs, view dead letters | Backend | `POST /api/v1/admin/jobs/{id}/retry`<br>`GET /api/v1/admin/jobs/failed` | None (BullMQ introspection) | N/A | Auth Service (admin only) | Later | P2 |

**Queue Configuration:**
- Exponential backoff: 5s, 10s, 20s
- Default 3 attempts
- Keep 1000 completed, 500 failed

---

## 9. Frontend Pages/Components

### 9.1 Authentication Pages

| Component | Purpose | Layer | API Routes | DB Tables | Queues | Dependencies | Phase | Priority |
|-----------|---------|-------|------------|-----------|--------|--------------|-------|----------|
| **Login Page** | Email/password and OAuth login | Frontend | `POST /api/v1/auth/login`<br>`POST /api/v1/auth/oauth/{provider}` | N/A | N/A | Auth API | MVP | P0 |
| **Registration Page** | New user sign-up with validation | Frontend | `POST /api/v1/auth/register` | N/A | N/A | Auth API | MVP | P0 |
| **Password Reset Flow** | Forgot password and reset pages | Frontend | `POST /api/v1/auth/forgot-password`<br>`POST /api/v1/auth/reset-password` | N/A | N/A | Auth API | MVP | P0 |
| **Email Verification Page** | Email verification handler | Frontend | `POST /api/v1/auth/verify-email` | N/A | N/A | Auth API | MVP | P0 |

**Tech Stack:**
- React Hook Form + Zod validation
- shadcn/ui components
- OAuth buttons for Google/GitHub

---

### 9.2 Dashboard & Navigation

| Component | Purpose | Layer | API Routes | DB Tables | Queues | Dependencies | Phase | Priority |
|-----------|---------|-------|------------|-----------|--------|--------------|-------|----------|
| **Main Dashboard** | Project list with filters and stats | Frontend | `GET /api/v1/research/list` | N/A | N/A | Research API | MVP | P0 |
| **Navigation Shell** | Top nav, sidebar, breadcrumbs | Frontend | N/A | N/A | N/A | Auth API (user context) | MVP | P0 |
| **User Profile Dropdown** | Profile, settings, logout menu | Frontend | `GET /api/v1/auth/me`<br>`POST /api/v1/auth/logout` | N/A | N/A | Auth API | MVP | P0 |

---

### 9.3 Research Workspace

| Component | Purpose | Layer | API Routes | DB Tables | Queues | Dependencies | Phase | Priority |
|-----------|---------|-------|------------|-----------|--------|--------------|-------|----------|
| **Idea Submission Form** | Multi-step research project creation | Frontend | `POST /api/v1/research/submit`<br>`POST /api/v1/files/presign-upload` | N/A | N/A | Research API, File API | MVP | P0 |
| **Progress View** | Real-time research generation progress | Frontend | `GET /api/v1/research/{id}/status`<br>`WS /ws/research/{id}/progress` | N/A | N/A | Research API, WebSocket | MVP | P0 |
| **Report Viewer** | PDF preview with navigation and benchmark visualization | Frontend | `GET /api/v1/research/{id}`<br>`GET /api/v1/research/{id}/download` | N/A | N/A | Research API | MVP | P0 |
| **Comments Panel** | Section-specific comments with threading | Frontend | `GET /api/v1/research/{id}/comments`<br>`POST /api/v1/research/{id}/comments`<br>`WS /ws/research/{id}/collaboration` | N/A | N/A | Collaboration API, WebSocket | MVP | P1 |
| **Chat Assistant Panel** | RAG-powered Q&A sidebar | Frontend | `POST /api/v1/research/{id}/chat`<br>`GET /api/v1/research/{id}/chat/history` | N/A | N/A | Chat API | MVP | P1 |
| **Refinement Dialog** | Request section refinements | Frontend | `POST /api/v1/research/{id}/refine` | N/A | N/A | Research API | MVP | P0 |
| **Version History Panel** | View and rollback versions | Frontend | `GET /api/v1/research/{id}/versions`<br>`POST /api/v1/research/{id}/rollback` | N/A | N/A | Research API | MVP | P1 |

**UI Components:**
- react-pdf for PDF preview
- Recharts for benchmark scores (radar charts, bar charts)
- Loading skeletons for async states
- Benchmark score visualization with 5-dimensional display

---

### 9.4 Settings & Management

| Component | Purpose | Layer | API Routes | DB Tables | Queues | Dependencies | Phase | Priority |
|-----------|---------|-------|------------|-----------|--------|--------------|-------|----------|
| **Profile Settings** | Update user profile and password | Frontend | `GET /api/v1/auth/me`<br>`PUT /api/v1/auth/password`<br>`DELETE /api/v1/users/me` | N/A | N/A | Auth API | MVP | P1 |
| **Team Management Page** | Invite and manage team members | Frontend | `GET /api/v1/research/{id}/members`<br>`POST /api/v1/research/{id}/invite`<br>`PUT /api/v1/research/{id}/members/{userId}/role`<br>`DELETE /api/v1/research/{id}/members/{userId}` | N/A | N/A | Collaboration API | MVP | P1 |
| **Billing Settings** | Subscription management and invoices | Frontend | `GET /api/v1/billing/subscription`<br>`POST /api/v1/billing/subscribe`<br>`PUT /api/v1/billing/update`<br>`POST /api/v1/billing/cancel`<br>`GET /api/v1/billing/invoices` | N/A | N/A | Billing API | MVP | P1 |
| **Monitoring Config Page** | Configure monitoring preferences | Frontend | `POST /api/v1/research/{id}/monitoring/enable`<br>`PUT /api/v1/research/{id}/monitoring/preferences`<br>`GET /api/v1/research/{id}/monitoring/alerts` | N/A | N/A | Monitoring API | MVP | P1 |

---

### 9.5 Admin Panel

| Component | Purpose | Layer | API Routes | DB Tables | Queues | Dependencies | Phase | Priority |
|-----------|---------|-------|------------|-----------|--------|--------------|-------|----------|
| **Admin Dashboard** | System health and metrics overview | Frontend | `GET /api/v1/health`<br>`GET /api/v1/ready`<br>`GET /api/v1/metrics` | N/A | N/A | Ops API | MVP | P2 |
| **Job Queue Monitor** | View and manage BullMQ jobs | Frontend | `GET /api/v1/admin/jobs/failed`<br>`POST /api/v1/admin/jobs/{id}/retry` | N/A | N/A | Admin API | Later | P2 |

---

### 9.6 Portfolio Pages

| Component | Purpose | Layer | API Routes | DB Tables | Queues | Dependencies | Phase | Priority |
|-----------|---------|-------|------------|-----------|--------|--------------|-------|----------|
| **Portfolio Dashboard** | View and manage portfolio of projects with analytics | Frontend | `GET /api/v1/portfolio`<br>`GET /api/v1/portfolio/analytics` | N/A | N/A | Portfolio API | Later | P2 |
| **Portfolio Comparison View** | Side-by-side project comparison with matrices | Frontend | `POST /api/v1/portfolio/compare`<br>`GET /api/v1/portfolio/{id}` | N/A | N/A | Portfolio API | Later | P2 |

**UI Components:**
- Project cards with status indicators
- Comparison tables and charts (Recharts)
- Portfolio analytics visualizations
- Tag and filter system
- Benchmark score radar charts

---

## Component Dependency Graph

```mermaid
graph TD
    %% Foundation Layer
    DB[Database Schema Prisma]
    REDIS[Redis + BullMQ]
    S3[S3 Service]
    LLM[LLM Adapter]
    PINECONE[Pinecone Service]

    %% Auth Layer
    AUTH[User Registration + Login]
    OAUTH[OAuth Integration]
    SESSION[Session Management]
    RBAC[RBAC Middleware]
    TIER[Tier Enforcement]

    %% Research Orchestration
    SUBMIT[Research Submission]
    PM[Project Manager AI]
    AGENTS[Expert AI Agents]
    SYNTH[Integration AI]
    REFINE[Refinement System]
    PROGRESS[Progress WebSocket]
    PORTFOLIO[Portfolio Management]

    %% Reports
    TEMPLATE[Template Engine]
    PDF[PDF Worker]
    EXPORT[Export Worker]
    VERSION[Version Control]
    DOWNLOAD[Download Handler]

    %% Collaboration
    INVITE[Invite Service]
    TEAM[Team Management]
    COMMENT[Comment Service]
    ACTIVITY[Activity Logger]
    COLLAB_WS[Collaboration WebSocket]

    %% Chat
    EMBED[Embedding Worker]
    CHAT[Chat Service]

    %% Monitoring
    MON_CFG[Monitoring Config]
    SCRAPER[Web Scraper]
    ALERTS[Alert Detection]

    %% Billing
    BILLING[Subscription Management]
    WEBHOOK[Stripe Webhook]
    RETENTION[Retention Worker]

    %% Ops
    HEALTH[Health Checks]
    EMAIL[Email Service]
    FILES[File Upload]
    AI_USAGE[AI Usage Logger]

    %% Frontend
    FE_AUTH[Frontend Auth Pages]
    FE_DASH[Frontend Dashboard]
    FE_WORKSPACE[Frontend Workspace]
    FE_SETTINGS[Frontend Settings]
    FE_PORTFOLIO[Frontend Portfolio]

    %% Dependencies
    DB --> AUTH
    DB --> SESSION
    DB --> SUBMIT
    DB --> PM
    
    AUTH --> SESSION
    AUTH --> OAUTH
    SESSION --> RBAC
    RBAC --> TIER
    
    RBAC --> SUBMIT
    RBAC --> TEAM
    RBAC --> COMMENT
    RBAC --> CHAT
    RBAC --> MON_CFG
    RBAC --> FILES
    
    SUBMIT --> PM
    PM --> AGENTS
    AGENTS --> SYNTH
    SYNTH --> TEMPLATE
    TEMPLATE --> PDF
    SYNTH --> EMBED
    
    PDF --> S3
    PDF --> DOWNLOAD
    DOWNLOAD --> VERSION
    
    REFINE --> AGENTS
    REFINE --> SYNTH
    
    RBAC --> PORTFOLIO
    PORTFOLIO --> FE_PORTFOLIO
    
    TIER --> BILLING
    BILLING --> WEBHOOK
    BILLING --> RETENTION
    
    INVITE --> TEAM
    TEAM --> RBAC
    COMMENT --> COLLAB_WS
    
    EMBED --> PINECONE
    PINECONE --> CHAT
    
    MON_CFG --> SCRAPER
    SCRAPER --> ALERTS
    ALERTS --> EMAIL
    
    LLM --> PM
    LLM --> AGENTS
    LLM --> SYNTH
    LLM --> CHAT
    LLM --> ALERTS
    LLM --> AI_USAGE
    
    %% Frontend dependencies
    AUTH --> FE_AUTH
    SUBMIT --> FE_WORKSPACE
    TEAM --> FE_SETTINGS
    BILLING --> FE_SETTINGS
    CHAT --> FE_WORKSPACE
    COMMENT --> FE_WORKSPACE
    PROGRESS --> FE_WORKSPACE
```

---

## Build Order Recommendation

### Phase 1: Foundation (Week 1-2)
1. Database Schema (Prisma migrations)
2. Redis + BullMQ setup
3. S3 Service
4. Health Checks
5. Shared Types and Validation

### Phase 2: Authentication (Week 2-3)
1. User Registration + Login
2. JWT + Refresh Token
3. OAuth Integration
4. RBAC Middleware
5. Frontend Auth Pages

### Phase 3: Core Research (Week 3-6)
1. Research Submission Handler
2. LLM Adapter Service
3. Project Manager AI
4. Expert AI Agent Framework
5. Individual Expert Agents (parallel)
6. Integration AI Service
7. Progress WebSocket
8. Frontend Workspace (Progress View)

### Phase 4: Reports (Week 6-7)
1. Template Engine
2. PDF Generation Worker
3. Version Control
4. Download Handler
5. Export System
6. Frontend Report Viewer

### Phase 5: Collaboration (Week 7-8)
1. Invite Service
2. Team Management
3. Comment System
4. Collaboration WebSocket
5. Activity Logger
6. Frontend Team/Comments UI

### Phase 6: Billing (Week 8-9)
1. Subscription Management
2. Stripe Webhook Handler
3. Tier Enforcement Middleware
4. Usage Limit Tracker
5. Retention Worker
6. Frontend Billing UI

### Phase 7: Advanced Features (Week 9-11)
1. Embedding Worker
2. Pinecone Integration
3. Chat Service
4. Monitoring Config
5. Web Scraper Worker
6. Alert Detection
7. Frontend Chat + Monitoring UI

### Phase 8: Polish & Testing (Week 11-12)
1. Refinement System
2. Email Service
3. File Upload Service
4. Admin Dashboard
5. E2E Testing
6. Performance Optimization

---

## Verification Checklist

### Coverage
- [x] All Feature Inventory items (Section 4.0) covered
- [x] Auth & Identity: FR-001, FR-002, FR-003, FR-004 ✓
- [x] Research Orchestration: FR-010, FR-011, FR-012, FR-013, FR-014, FR-015 ✓
- [x] Reports & Versioning: FR-020, FR-021, FR-022 ✓
- [x] Collaboration: FR-030, FR-031, FR-032 ✓
- [x] Chat: FR-040 ✓
- [x] Monitoring: FR-050 ✓
- [x] Billing: FR-060, FR-061, FR-062 ✓
- [x] Admin & Ops: FR-070, FR-071 ✓

### Dependencies
- [x] Dependencies explicitly listed for each component
- [x] Build order is determinable from dependency graph
- [x] Circular dependencies avoided
- [x] Foundation components identified (DB, Redis, S3, LLM Adapter)

### Phases
- [x] MVP vs Later phase marked for each component
- [x] Priority (P0/P1/P2) assigned
- [x] Critical path identified (P0 components)

### Interfaces
- [x] API routes mapped from Section 7.1
- [x] Database tables mapped from Section 8.1.1 (including `ai_usage_logs` from 8.1.5)
- [x] Job queues mapped from Section 8.1.2
- [x] WebSocket endpoints included
- [x] Input/output contracts specified

### Integration Readiness
- [x] Clear component boundaries
- [x] Loose coupling principles applied
- [x] Explicit contracts defined
- [x] Error handling strategy per component
- [x] Testing strategy implied by dependencies

---

## Notes

### Parallelization Opportunities
- All 8+ Expert AI Agents can be built in parallel once the framework exists
- Frontend pages can be built in parallel with backend if contracts are clear
- Collaboration and Chat systems are independent and can be built in parallel
- Monitoring and Billing systems are independent

### Critical Path (P0 Components)
1. Database Schema
2. Auth (Registration, Login, RBAC)
3. Research Submission
4. Project Manager AI
5. Expert AI Agents
6. Integration AI
7. Template Engine + PDF Worker
8. Download Handler
9. Progress WebSocket
10. Frontend (Auth, Dashboard, Workspace core)

### Later Phase Features (P2+)
- MFA (FR-004) - Section 1.4
- Portfolio & Comparison (FR-015) - Section 2.6, 9.6
- White-label Templates (FR-022) - Section 3.4
- Admin Job Control (FR-071) - Section 8.5
- Weekly Digest Worker - Section 6.3
- Notification Service (in-app) - Section 8.4
- Branding Service - Section 3.4

### Optional External Integrations (Future Enhancements)

The following external data sources are mentioned in the build guide but are optional for MVP:

| External API | Primary Agent | Use Case |
|--------------|---------------|----------|
| Crunchbase API | Market Intelligence AI | Competitor funding, company data |
| PitchBook API | Finance AI | Investment data, valuations |
| arXiv API | Engineering AI, OSINT AI | Academic research papers |
| Semantic Scholar API | Engineering AI | Paper metadata and citations |
| USPTO Patent API | OSINT AI | US patent searches |
| EPO Open Patent Services | OSINT AI | European patent data |
| WIPO Global Brand Database | OSINT AI | Trademark searches |
| Data.gov API | Legal/Policy AI | Government datasets |
| Reddit API | Consumer Psychology AI | Social sentiment |
| News APIs | Market Intelligence AI | Industry news tracking |

These can be integrated by Expert AI Agents in future phases to enhance research quality and source diversity. The LLM Adapter handles web search capabilities for MVP via Perplexity API.

---

**End of Component Breakdown**

