# ResearchX AI-Assisted Build Strategy

**Version:** 2.0  
**Approach:** Incremental Skeleton-First Development  
**Last Updated:** 2025  
**Status:** Active Strategy

---

## Core Philosophy

**Build working code incrementally, not perfect documentation of code that doesn't exist.**

This strategy prioritizes:
1. **Working skeleton first** - Prove architecture with minimal end-to-end flow
2. **Templates over prompts** - Reusable patterns for 80% of components
3. **Incremental building** - Add features one at a time, test, iterate
4. **Learn from integration** - Discover issues early, fix architecture as needed

---

## Phase 1: Working Skeleton (Week 1)

**Goal:** Get a minimal end-to-end flow working to validate architecture.

### Step 1.1: Database Schema & Foundation

**Time:** 1-2 days

**What to Build:**
- Complete Prisma schema (all tables from `system_build_guide.md` Section 8.1.1)
- Initial migration
- Seed script with test data
- Health endpoints (`GET /api/v1/health`, `GET /api/v1/ready`)

**Reference:**
- `system_build_guide.md` Section 8.1.1 (Database Schema)
- `system_build_guide.md` Section 7.1.9 (Ops Endpoints)

**Acceptance Criteria:**
- [ ] `npx prisma migrate dev` runs successfully
- [ ] All tables created with indexes
- [ ] Health endpoint returns 200
- [ ] Ready endpoint checks database connection

**AI Prompt Template:**
```
I'm setting up the database foundation for ResearchX.

Reference: docs/system_build_guide.md Section 8.1.1

Create:
1. Complete Prisma schema with all tables:
   - users, subscriptions, research_projects, research_tasks, benchmark_scores
   - refresh_tokens, email_verification_tokens, password_reset_tokens, oauth_accounts
   - team_members, project_invites, comments, activity_log
   - attachments, report_versions, monitoring_configs, monitoring_alerts
   - notifications, chat_messages, mrp_chunks, stripe_events

2. All relationships, indexes, and constraints from the schema

3. Initial migration file

4. Seed script with sample data (1 user, 1 research project)

5. Health endpoints in NestJS

Follow NestJS best practices. Use TypeScript strict mode.
```

---

### Step 1.2: Minimal Auth Flow

**Time:** 1-2 days

**What to Build:**
- User registration (email + password)
- Login (JWT access token)
- Refresh token (httpOnly cookie, basic rotation)
- Protected route middleware
- **Skip:** OAuth, MFA, password reset, email verification (add later)

**Reference:**
- `system_build_guide.md` Section 3.2.1 (Authentication Service)
- `system_build_guide.md` Section 7.1.1 (Auth Endpoints)

**Acceptance Criteria:**
- [ ] User can register with email/password
- [ ] User can login and receive JWT
- [ ] Protected route requires valid JWT
- [ ] Refresh token stored in httpOnly cookie
- [ ] Basic refresh token rotation works

**AI Prompt Template:**
```
I'm implementing minimal authentication for ResearchX skeleton.

Reference: docs/system_build_guide.md Section 3.2.1, 7.1.1

Build:
1. POST /api/v1/auth/register
   - Validate email/password (min 12 chars, bcrypt cost 12)
   - Create user record
   - Return JWT access token

2. POST /api/v1/auth/login
   - Validate credentials
   - Return JWT access token
   - Set refresh token in httpOnly cookie

3. POST /api/v1/auth/refresh
   - Validate refresh token from cookie
   - Issue new access token
   - Rotate refresh token

4. JWT Guard middleware
   - Validate access token
   - Extract user from token

5. GET /api/v1/auth/me (protected)
   - Return current user info

Use Passport.js with JWT strategy. Store refresh tokens in database.
Skip OAuth, MFA, password reset for now - add later.
```

---

### Step 1.3: One Research Project End-to-End (Mock AI)

**Time:** 2-3 days

**What to Build:**
- Research submission endpoint
- BullMQ queue setup (`research:submissions`)
- Mock Project Manager AI (returns hardcoded task list)
- Mock Expert AI Agent (returns hardcoded JSON + markdown)
- Mock Integration AI (combines mock outputs)
- PDF generation worker (basic template)
- Download endpoint
- **Use mock data, not real LLM calls**

**Reference:**
- `system_build_guide.md` Section 5.1 (Research Generation Flow)
- `system_build_guide.md` Section 7.1.2 (Research Endpoints)

**Acceptance Criteria:**
- [ ] User can submit research project
- [ ] Job enqueued in `research:submissions` queue
- [ ] Worker processes job and creates tasks
- [ ] Mock agent returns structured output
- [ ] PDF generates successfully
- [ ] User can download PDF
- [ ] Full flow works end-to-end

**AI Prompt Template:**
```
I'm implementing a mock end-to-end research flow to validate architecture.

Reference: docs/system_build_guide.md Section 5.1

Build:
1. POST /api/v1/research/submit
   - Validate input (title, description, industry)
   - Create research_projects record (status='submitted')
   - Enqueue job to 'research:submissions' queue

2. BullMQ Worker: research:submissions
   - Update status to 'processing'
   - Call Mock Project Manager AI (returns hardcoded task list with 3 tasks)
   - Create research_tasks records
   - Enqueue jobs to 'research:tasks' queue

3. BullMQ Worker: research:tasks
   - Call Mock Expert Agent (returns hardcoded JSON + markdown)
   - Update research_tasks with result_data and markdown_report
   - When all tasks complete, enqueue to 'research:synthesis'

4. BullMQ Worker: research:synthesis
   - Mock Integration AI (combines all task outputs)
   - Create report_versions record
   - Enqueue to 'pdf:generation'

5. BullMQ Worker: pdf:generation
   - Generate basic PDF with Puppeteer
   - Upload to S3
   - Create attachments record
   - Update research_projects status='completed'

6. GET /api/v1/research/{id}/download
   - Return presigned S3 URL

Use hardcoded mock data - no real LLM calls yet. This proves the architecture works.
```

---

### Step 1.4: Basic Frontend

**Time:** 1-2 days

**What to Build:**
- Login page
- Dashboard (list research projects)
- Project detail page (view PDF)
- **No fancy UI, just functional**

**Reference:**
- `system_build_guide.md` Section 6.1.1 (Frontend Tech)

**Acceptance Criteria:**
- [ ] User can login
- [ ] Dashboard shows research projects
- [ ] User can view project details
- [ ] User can download PDF
- [ ] Basic error handling works

**AI Prompt Template:**
```
I'm building the minimal frontend for ResearchX skeleton.

Reference: docs/system_build_guide.md Section 6.1.1

Build:
1. Register/Login Page
   - Email/password form
   - Call POST /api/v1/auth/login
   - Call POST /api/v1/auth/register
   - Store JWT in localStorage
   - Redirect to dashboard

2. Dashboard Page
   - Call GET /api/v1/research/list
   - Display projects in simple list
   - Link to project detail

3. Project Detail Page
   - Call GET /api/v1/research/{id}
   - Show project info
   - Download PDF button (calls GET /api/v1/research/{id}/download)

Use:
- React 18 + TypeScript
- Vite
- React Router v6
- TanStack Query for data fetching
- Basic Tailwind styling (no shadcn/ui yet)

Keep it simple - functional, not beautiful.
```

---

### Step 1.5: Integration Test

**Time:** 0.5 days

**What to Build:**
- E2E test: Register → Login → Submit Research → Download PDF
- Verify full flow works

**Acceptance Criteria:**
- [ ] E2E test passes
- [ ] All integration points work
- [ ] No critical bugs

---

## Phase 2: Create Reusable Templates (Week 2)

**Goal:** Build templates for 80% of components, not individual prompts.

### Step 2.1: NestJS Service Template

**Location:** `templates/nestjs-service.template.ts`

**What to Include:**
- Standard service structure
- Prisma injection
- Error handling pattern
- Logging
- TypeScript interfaces

**Reference:** `docs/PRACTICAL_APPROACH.md` Template 1

---

### Step 2.2: NestJS Controller Template

**Location:** `templates/nestjs-controller.template.ts`

**What to Include:**
- Standard REST endpoints
- DTO validation
- RBAC guards
- Error responses
- Pagination support

**Reference:** `docs/PRACTICAL_APPROACH.md` Template 2

---

### Step 2.3: BullMQ Worker Template

**Location:** `templates/bullmq-worker.template.ts`

**What to Include:**
- Queue processor setup
- Job payload typing
- Error handling with retries
- Progress updates
- Status tracking

**Reference:** `docs/PRACTICAL_APPROACH.md` Template 3

---

### Step 2.4: Expert AI Agent Template

**Location:** `templates/expert-ai-agent.template.ts`

**What to Include:**
- Base class structure
- Prompt generation pattern
- Response parsing
- Error handling
- Result storage

**Reference:** `docs/PRACTICAL_APPROACH.md` Template 4

---

### Step 2.5: Frontend Page Template

**Location:** `templates/frontend-page.template.tsx`

**What to Include:**
- React component structure
- TanStack Query setup
- Error handling
- Loading states
- Form handling (if needed)

**Reference:** `docs/PRACTICAL_APPROACH.md` Template 5

---

### Step 2.6: Integration Test Template

**Location:** `templates/integration-test.template.ts`

**What to Include:**
- Test setup (Supertest)
- Database seeding
- Mock external services
- Cleanup after tests

---

## Phase 3: Incremental Feature Building (Week 3+)

**Build features one at a time, test, integrate, move on.**

**Note:** This phase corresponds to **Phase 4** in `Implementation_Architecture.md` (Steps 13-19). The step numbers here (3.1-3.9) are for strategy organization; refer to `Implementation_Architecture.md` for detailed step-by-step instructions.

### Build Order (Critical Path First)

#### 3.1: Real Authentication (Week 3)

**Add to skeleton:**
- OAuth (Google, GitHub)
- Password reset flow
- Email verification
- Password change endpoint
- Account deletion with retention cleanup
- Refresh token family tracking

**Use:** Templates + `system_build_guide.md` Section 3.2.1, 7.1.1, 9.1.3

**Key Implementation Details:**
- Refresh tokens stored as hashes, rotated on every refresh
- Account deletion: soft-delete with 30-day grace period, triggers retention cleanup
- On subscription tier change: revoke all refresh tokens to force re-auth

**AI Prompt Template:**
```
I'm implementing real authentication features for ResearchX.

Reference: docs/system_build_guide.md Section 3.2.1, 7.1.1, 9.1.2, 9.1.3

Build:
1. OAuth Integration (POST /api/v1/auth/oauth/{provider})
   - Support providers: 'google', 'github'
   - Use Passport.js with GoogleStrategy and GitHubStrategy
   - Handle OAuth callback flow
   - Create or link oauth_accounts record
   - If new user: create user record, set email_verified=true
   - If existing user: link OAuth account to existing user
   - Return JWT access token and set refresh token in httpOnly cookie

2. Password Reset Flow
   - POST /api/v1/auth/forgot-password: Generate secure token (32 bytes), hash with bcrypt (cost 12), store in password_reset_tokens, set expires_at = now() + 1 hour, send email, rate limit 3 per hour
   - POST /api/v1/auth/reset-password: Validate token hash, check expiration, validate new password (min 12 chars), update password, delete token, revoke all refresh tokens

3. Email Verification
   - POST /api/v1/auth/verify-email: Validate token hash, check expiration (24 hours), set email_verified=true, delete token
   - POST /api/v1/auth/resend-verification: Rate limit 1 per 60 seconds, generate new token, send email
   - Auto-generate verification token on user registration

4. Password Change (PUT /api/v1/auth/password)
   - Require JWT authentication
   - Verify current_password against users.password_hash
   - Validate new_password (min 12 chars, different from current)
   - Hash new password, update users.password_hash
   - Revoke all refresh tokens (force re-login on all devices)

5. Account Deletion (DELETE /api/v1/users/me)
   - Require JWT authentication
   - Soft-delete: set users.status = 'deleted', anonymize PII (email = 'deleted_{user_id}@deleted.local', name = 'Deleted User'), set deleted_at
   - Revoke all refresh tokens
   - Enqueue retention-cleanup job with mode: "user", hard_delete: false
   - Retention cleanup worker: 30-day grace period, then hard-delete all user data (DB, S3, Pinecone)

6. Refresh Token Family Tracking
   - Store refresh tokens as hashes (bcrypt, cost 12) in refresh_tokens table
   - Add family_id column (UUID), all tokens from same login share same family_id
   - POST /api/v1/auth/refresh: Rotate token (revoke old, issue new with same family_id)
   - If revoked token reused: revoke entire family (sign-out everywhere)
   - On subscription tier change: revoke all refresh tokens for user

7. RBAC Middleware
   - Create @Roles(...roles) decorator and RolesGuard (implements CanActivate)
   - Create @RequirePermission(permission) decorator
   - Role hierarchy: Enterprise > Premium > Basic > Free
   - Use @UseGuards(JwtAuthGuard, RolesGuard) on controllers

Security: All tokens stored as hashes only. Never store plaintext tokens. Single-use tokens deleted after use.
```

---

#### 3.2: Real AI Orchestration (Week 4-5)

**Replace mocks with real implementations:**
- LLM Adapter Service (provider-agnostic with fallback chain)
- Project Manager AI (real LLM calls)
- Expert AI Agent Framework
- 2-3 Expert Agents (Market Intelligence, Finance, Engineering)
- Integration AI (real synthesis with benchmark scores)
- Refinement flow with delta updates
- Version control system
- Export functionality (DOCX/MD/HTML)
- Vector cleanup on version updates

**Use:** Expert AI Agent Template + `system_build_guide.md` Section 3.1, 4.1.10, 5.3, 6.1.3, 8.1.3

**New Job Queues:**
- `research:refinements` - Section refinement requests
- `exports:generation` - DOCX/MD/HTML exports

**AI Prompt for LLM Adapter Service:**
```
I'm implementing the LLM Adapter Service for ResearchX.

Reference: docs/system_build_guide.md Section 6.1.3

This is a complex component requiring provider-agnostic interface.

Requirements:
1. Implement LLMProvider interface (chat, embed methods)
2. Fallback chain: OpenAI → Anthropic → Gemini (for cost/availability)
3. Retry rules: only failover on timeout/5xx/provider outage
4. Do NOT failover on deterministic 4xx validation errors
5. Error handling with exponential backoff
6. Token usage tracking

Implementations: OpenAIProvider, AnthropicProvider, GeminiProvider
```

**AI Prompt for Project Manager AI:**
```
I'm implementing the Project Manager AI service.

Reference: docs/system_build_guide.md Section 3.1.1

This is a complex component - use the Expert AI Agent Template as base.

Requirements:
1. Analyze idea complexity and scope
2. Decompose into specialized sub-tasks
3. Assign tasks to Expert AIs
4. Define success criteria
5. Create dependency graph
6. Estimate completion time per task

Use LLM Adapter Service.
Return structured task list matching research_tasks schema.
```

**AI Prompt for Expert AI Agent Framework:**
```
I'm implementing the Expert AI Agent Framework for ResearchX.

Reference: docs/system_build_guide.md Section 3.1.2, docs/Implementation_Architecture.md Step 14.3

This is a complex component - create a base framework that all expert agents will use.

Requirements:
1. Base class/interface with common execution logic
2. Use LLM Adapter Service for all LLM calls (provider-agnostic with fallback)
3. Execute domain-specific research independently
4. Return structured output: JSON (result_data) + Markdown report
5. Error handling and retries with exponential backoff
6. Result storage pattern for research_tasks table (result_data JSONB + markdown_report TEXT)
7. Support for isolated sub-task context execution
8. Logging for debugging and monitoring
9. Token usage tracking (automatic via LLM Adapter)

Base Structure:
- Abstract base class or interface defining executeTask method
- Common prompt building utilities
- Response parsing and validation
- Error handling wrapper
- Result formatting (JSON + Markdown)

Template Location: backend/src/modules/ai/services/expert-agent.service.ts (current mock implementation)

The framework should be extensible so individual agents can:
- Override domain-specific prompt templates
- Customize response structure
- Add domain-specific validation
```

**AI Prompt for Expert AI Agents (Template for All Agents):**
```
I'm implementing [Agent Name] Expert AI Agent for ResearchX.

Reference: docs/system_build_guide.md Section 3.1.2, docs/Implementation_Architecture.md Step 14.4

This is a REUSABLE TEMPLATE - replace [Agent Name] and agent-specific details for each agent.

This agent should use the Expert AI Agent Framework as base.

Available Agents (8+ total, MVP starts with 2-3):
1. market_intelligence_ai (MVP Priority)
2. finance_ai (MVP Priority)
3. engineering_ai (MVP Priority)
4. consumer_psychology_ai
5. legal_policy_ai
6. marketing_ai
7. risk_analysis_ai
8. osint_ai (Premium+)

For MVP: Implement Market Intelligence, Finance, and Engineering agents first.
For Phase 2+: Use this same template to implement remaining agents.

Requirements:
1. Extend/implement Expert AI Agent Framework
2. Use LLM Adapter Service (already integrated in framework)
3. Receive task context: task_id, task_name, assigned_agent, research_project_id
4. Fetch research project details from database for full context
5. Execute domain-specific research using LLM
6. Return structured output matching schema:
   - result_data: JSON object with domain-specific fields
   - markdown_report: Professional Markdown formatted report

Domain-Specific Requirements (Customize for each agent):

**Market Intelligence AI (MVP):**
- Knowledge Sources: Crunchbase, industry reports, news articles (simulated via LLM knowledge)
- Output: Competitive analysis, market sizing, SWOT analysis
- Structured Data: competitors[], market_size, growth_rate, market_gaps[], trends[]
- Markdown Sections: Executive Summary, Competitive Landscape, Market Size & Growth, Market Opportunities, SWOT Analysis

**Finance AI (MVP):**
- Knowledge Sources: Industry benchmarks, funding databases, financial reports (simulated via LLM knowledge)
- Output: Startup costs, revenue projections, funding options
- Structured Data: startup_costs{}, revenue_projections{}, funding_options[], profitability_timeline, break_even_analysis{}
- Markdown Sections: Startup Costs, Revenue Projections, Funding Options, Break-Even Analysis, Profitability Timeline

**Engineering AI (MVP):**
- Knowledge Sources: Technical documentation, Stack Overflow, GitHub (simulated via LLM knowledge)
- Output: Tech stack recommendations, development timeline, architecture suggestions
- Structured Data: tech_stack{}, development_timeline{}, team_requirements{}, technical_risks[], architecture_recommendations{}
- Markdown Sections: Recommended Tech Stack, Development Timeline, Team Requirements, Architecture Recommendations, Technical Risks

**Consumer Psychology AI:**
- Knowledge Sources: Academic papers, consumer research, social sentiment (simulated via LLM knowledge)
- Output: Target audience profiles, pain points, psychographics
- Structured Data: target_audience{}, pain_points[], psychographics{}, behavior_patterns[], user_personas[]
- Markdown Sections: Target Audience Analysis, Pain Points, Psychographics, Behavior Patterns, User Personas

**Legal/Policy AI:**
- Knowledge Sources: Government databases, legal documents, compliance guides (simulated via LLM knowledge)
- Output: Regulatory requirements, compliance checklist, risk assessment
- Structured Data: regulatory_requirements[], compliance_checklist[], legal_risks[], permits_licenses[], data_privacy_requirements[]
- Markdown Sections: Regulatory Requirements, Compliance Checklist, Legal Risks, Permits & Licenses, Data Privacy Requirements

**Marketing AI:**
- Knowledge Sources: Marketing case studies, growth hacking resources (simulated via LLM knowledge)
- Output: Go-to-market strategy, channels, messaging, growth tactics
- Structured Data: go_to_market_strategy{}, marketing_channels[], messaging_framework{}, growth_tactics[], budget_allocation{}
- Markdown Sections: Go-to-Market Strategy, Marketing Channels, Messaging Framework, Growth Tactics, Budget Allocation

**Risk Analysis AI:**
- Knowledge Sources: Industry risk databases, failure case studies (simulated via LLM knowledge)
- Output: Risk identification, mitigation strategies, probability assessment
- Structured Data: identified_risks[], risk_probability{}, mitigation_strategies[], contingency_plans[], risk_matrix{}
- Markdown Sections: Identified Risks, Risk Probability Assessment, Mitigation Strategies, Contingency Plans, Risk Matrix

**OSINT AI (Premium+):**
- Knowledge Sources: Patent databases, grant databases, job boards, social media (simulated via LLM knowledge)
- Output: IP analysis, funding opportunities, hiring signals, sentiment analysis
- Structured Data: ip_analysis{}, funding_opportunities[], hiring_signals{}, sentiment_analysis{}, competitive_intelligence{}
- Markdown Sections: IP Analysis, Funding Opportunities, Hiring Signals, Sentiment Analysis, Competitive Intelligence

Prompt Engineering:
1. System prompt: Define agent role, domain expertise, output format requirements
2. User prompt: Include task context, research project details (title, description, industry, etc.), specific research questions
3. Use structured JSON output mode (response_format: { type: 'json_object' })
4. Temperature: 0.3 for consistency
5. Max tokens: 4000-6000 depending on domain complexity

Error Handling:
- LLM failures: Retry with exponential backoff (handled by framework)
- Invalid JSON: Parse error handling, fallback to minimal structure
- Missing fields: Validation with warnings, use defaults where appropriate

Testing:
- Test with various task types
- Verify structured output matches expected schema
- Ensure Markdown is well-formatted and professional
- Test error scenarios (LLM failure, invalid response)

Use the current mock implementation as reference for expected output structure.
```

**AI Prompt for Integration AI:**
```
I'm implementing the Integration AI service.

Reference: docs/system_build_guide.md Section 3.1.3

This is a complex component requiring synthesis logic.

Requirements:
1. Holistic reading of entire document
2. Gap identification and cross-reference generation
3. Executive summary generation
4. Next steps generation
5. Benchmark score calculation (5 dimensions: market_viability, implementation_difficulty, competitive_advantage, financial_feasibility, overall_success_probability)
6. Store scores in benchmark_scores table with reasoning JSONB

Critical Rule: Integration AI does NOT alter factual content - only improves connectivity and presentation.
```

**AI Prompt for Refinement Flow:**
```
I'm implementing the refinement flow for ResearchX.

Reference: docs/system_build_guide.md Section 4.1.10, 5.3

Build:
1. POST /research/{id}/refine endpoint
2. Identify affected agents for requested sections
3. Check cache for unchanged sections (reuse from research_tasks)
4. Re-run only affected agents
5. Integration AI updates only changed sections
6. Increment version number
7. Create new report_versions row with parent_report_version_id
8. Vector cleanup: Delete Pinecone vectors where report_version_id = previous_version_id
9. Delete corresponding mrp_chunks rows from PostgreSQL
10. Generate fresh embeddings via embeddings:generate queue

Use research:refinements queue for async processing.
```

**AI Prompt for Export Functionality:**
```
I'm implementing export functionality for ResearchX.

Reference: docs/system_build_guide.md Section 4.1.6, 7.1.2

Build:
1. POST /research/{id}/export endpoint
2. Support formats: DOCX, MD, HTML
3. Use exports:generation queue for async processing
4. Store exports as attachments with kind=export
5. Return presigned S3 URL for download

Use docx library for DOCX generation, markdown for MD, HTML template for HTML.
```

**AI Prompt for Version History:**
```
I'm implementing version history tracking for ResearchX.

Reference: docs/system_build_guide.md Section 3.3.3, 7.1.2, 8.1.1 (report_versions table), docs/explanation_only/step_14_implementation_order.md Section 1.1

This is a straightforward component - use NestJS Controller Template as base.

Requirements:
1. Endpoint: GET /api/v1/research/{id}/versions
2. Query report_versions table filtered by research_project_id
3. Order by version_number DESC (newest first)
4. Include metadata in response:
   - version_id (UUID)
   - version_number (integer)
   - status (generating, ready, failed)
   - created_at (timestamp)
   - created_by (user UUID, nullable)
   - parent_report_version_id (UUID, nullable for root version)
   - notes (text, nullable)
   - page_count (integer, nullable)
   - file_size_bytes (bigint, nullable)
5. Enforce RBAC: User must have at least 'viewer' role on research project
6. Return paginated results (default limit: 20, max: 100)
7. Response format:
   {
     "data": [
       {
         "version_id": "uuid",
         "version_number": 3,
         "status": "ready",
         "created_at": "2024-01-15T10:30:00Z",
         "created_by": "user_uuid",
         "parent_report_version_id": "uuid",
         "notes": "Refined market analysis section",
         "page_count": 45,
         "file_size_bytes": 2048576
       }
     ],
     "pagination": {
       "page": 1,
       "limit": 20,
       "total_count": 3,
       "total_pages": 1
     }
   }

Files to create/modify:
- backend/src/modules/research/research.controller.ts - Add GET /research/{id}/versions endpoint
- backend/src/modules/research/research.service.ts - Add getVersionHistory(researchProjectId: string, userId: string, page: number, limit: number) method

Error Handling:
- 404 if research project not found
- 403 if user doesn't have access to project
- 400 if pagination parameters invalid

Use Prisma to query report_versions with proper joins if needed for user information.
```

**AI Prompt for Rollback Functionality:**
```
I'm implementing rollback functionality for ResearchX.

Reference: docs/system_build_guide.md Section 3.3.3, 7.1.2, 8.1.1 (report_versions table), docs/explanation_only/step_14_implementation_order.md Section 1.2

This is a complex component requiring careful version management.

Requirements:
1. Endpoint: POST /api/v1/research/{id}/rollback
2. Request body: { target_version_number: number } or { target_version_id: string }
3. Validate user is project owner (only owners can rollback - check team_members.role = 'owner')
4. Find target version in report_versions table
5. Validate target version exists and belongs to research project
6. Create new version based on target version:
   - Copy report content from target version (get from report_versions.mrp_pdf_attachment_id → attachments → S3)
   - Get latest version_number for project, increment by 1
   - Create new report_versions row with:
     * research_project_id (same as target)
     * version_number (incremented)
     * status = 'ready' (or 'generating' if PDF needs regeneration)
     * parent_report_version_id = target_version_id
     * created_by = current user ID
     * Copy other metadata (page_count, file_size_bytes) if available
7. Update research_projects.current_report_version_id (if column exists) to new version
8. Trigger vector cleanup for previous version (see Vector Cleanup prompt)
9. Trigger embeddings:generate queue for new version
10. Return new version details

Files to create/modify:
- backend/src/modules/research/research.controller.ts - Add POST /research/{id}/rollback endpoint
- backend/src/modules/research/research.service.ts - Add rollbackToVersion(researchProjectId: string, targetVersionNumber: number, userId: string) method
- Use VectorCleanupService (see Vector Cleanup prompt) for cleanup

Error Handling:
- 404 if research project or target version not found
- 403 if user is not project owner
- 400 if target version is invalid (e.g., trying to rollback to current version)
- 500 if S3 file retrieval fails

Critical Rules:
- Only project owners can rollback (not editors or viewers)
- Rollback creates a NEW version (doesn't modify existing versions)
- Must trigger vector cleanup to prevent stale RAG context
- Must regenerate embeddings for new version
```

**AI Prompt for Vector Cleanup on Version Updates:**
```
I'm implementing vector cleanup functionality for ResearchX version management.

Reference: docs/system_build_guide.md Section 8.1.3 (Pinecone), Section 8.1.1 (mrp_chunks table), docs/explanation_only/step_14_implementation_order.md Section 1.3

This is a critical component to prevent stale RAG context when versions change.

Requirements:
1. Create utility service: backend/src/modules/research/services/vector-cleanup.service.ts
2. Method: cleanupVectorsForVersion(reportVersionId: string): Promise<void>
3. Implementation steps:
   a. Query mrp_chunks table for all rows where report_version_id = reportVersionId
   b. Extract pinecone_vector_id from each chunk
   c. Delete vectors from Pinecone using vector IDs (batch delete if possible)
   d. Delete mrp_chunks rows from PostgreSQL where report_version_id = reportVersionId
   e. Log cleanup operation (number of vectors deleted, number of chunks deleted)
4. Error handling:
   - If Pinecone deletion fails, log error but continue with PostgreSQL cleanup
   - If PostgreSQL deletion fails, throw error (transactional integrity)
   - Handle partial failures gracefully (log warnings)

Integration Points:
- Call from refinement.service.ts when creating new version
- Call from research.service.ts when rolling back to version
- Call before generating new embeddings for new version

Files to create/modify:
- backend/src/modules/research/services/vector-cleanup.service.ts - New service
- backend/src/modules/research/services/refinement.service.ts - Add cleanup call after version creation
- backend/src/modules/research/research.service.ts - Add cleanup call in rollbackToVersion method

Dependencies:
- Pinecone client (already configured in project)
- Prisma client for database operations
- Logger for operation tracking

Critical Rules:
- Always cleanup old vectors BEFORE generating new embeddings
- Cleanup must be idempotent (safe to call multiple times)
- Log all cleanup operations for audit trail
- Handle Pinecone API errors gracefully (don't fail entire operation if Pinecone is down)
```

**AI Prompt for Enhanced Export Functionality:**
```
I'm implementing comprehensive export functionality for ResearchX.

Reference: docs/system_build_guide.md Section 4.1.6, 7.1.2, 8.1.4 (S3), docs/explanation_only/step_14_implementation_order.md Section 3.1-3.2

This is a complex component requiring multi-format generation and S3 integration.

Requirements:
1. Endpoint: POST /api/v1/research/{id}/export
   - Request body: { format: 'docx' | 'md' | 'html', version_number?: number }
   - Default to latest version if version_number not specified
   - Enforce RBAC (user must have at least 'viewer' role)
   - Queue job to exports:generation queue
   - Return: { export_id: string, status: 'queued', estimated_completion_seconds: number }

2. Worker: exports:generation queue processor
   - Location: workers/export-worker/src/processors/export-generation.processor.ts
   - Job payload: { research_project_id: string, report_version_id: string, format: string, requested_by: string }
   - Implementation:
     a. Fetch report content from report_versions table
     b. Get markdown content (from report_versions or research_tasks aggregation)
     c. Generate export based on format:
        - DOCX: Use 'docx' library (npm install docx)
          * Create Document with proper styling
          * Convert markdown to DOCX structure
          * Include sections, headers, lists, tables
          * Add page numbers, table of contents if possible
        - MD: Use markdown directly (may need formatting cleanup)
        - HTML: Convert markdown to HTML using 'marked' or 'markdown-it'
          * Apply CSS styling for professional appearance
          * Include proper document structure (<html>, <head>, <body>)
          * Add ResearchX branding/header if configured
     d. Generate unique S3 key: exports/{research_project_id}/{export_id}.{ext}
     e. Upload file to S3 using S3Service
     f. Create attachments row:
        * kind = 'export'
        * research_project_id = research_project_id
        * fileName = `research_report_v{version_number}.{ext}`
        * contentType = application/vnd.openxmlformats-officedocument.wordprocessingml.document (DOCX) or text/markdown (MD) or text/html (HTML)
        * s3Key = S3 key (without bucket prefix)
        * sizeBytes = file size
        * status = 'completed'
     g. Update job status to completed
     h. Handle errors: Update status to 'failed', log error details

3. Download Endpoint: GET /api/v1/research/{id}/exports/{exportId}/download
   - Find attachment by export_id (attachment ID)
   - Validate user has access to research project
   - Generate presigned GET URL using S3Service.getPresignedUrl()
   - Return: { download_url: string, expires_in: number }

Files to create/modify:
- backend/src/modules/research/research.controller.ts - Add POST /research/{id}/export and GET /research/{id}/exports/{exportId}/download endpoints
- backend/src/modules/research/research.service.ts - Add requestExport() and getExportDownloadUrl() methods
- workers/export-worker/src/processors/export-generation.processor.ts - Create worker processor
- workers/export-worker/src/index.ts - Register processor with queue

Dependencies:
- docx library for DOCX generation
- marked or markdown-it for HTML conversion
- S3Service for file storage
- Prisma for database operations

Error Handling:
- 404 if research project or version not found
- 403 if user doesn't have access
- 400 if format is invalid
- 500 if export generation fails (queue job will handle retries)
- 404 if export not found when downloading

Critical Rules:
- Exports are async (queue-based) - return job ID immediately
- Support all three formats: DOCX, MD, HTML
- Store exports in S3 with proper organization
- Presigned URLs expire after 15 minutes (default)
- Export files should be readable and professionally formatted
```

**AI Prompt for S3 Presigned URL Enhancement:**
```
I'm enhancing the S3 service to support presigned PUT URLs for uploads and ensure GET URLs work for exports.

Reference: docs/system_build_guide.md Section 8.1.4 (AWS S3), docs/explanation_only/step_14_implementation_order.md Section 2.1-2.2

This is a foundational component needed for both Step 14 exports and Step 14.5 uploads.

Requirements:
1. Enhance S3Service: backend/src/common/s3/s3.service.ts
2. Add method: generatePresignedUploadUrl(key: string, contentType: string, expiresIn: number = 900): Promise<string>
   - For mock mode: Return mock URL or local path (for development)
   - For production: Use AWS SDK S3Client.getSignedUrl() with PutObjectCommand
   - Set Content-Type header in presigned URL
   - Set expiration (default 15 minutes = 900 seconds)
   - Validate content-type if needed (security)
3. Verify existing method: getPresignedUrl(key: string, expiresIn: number = 3600): Promise<string>
   - Should use GetObjectCommand
   - Default expiration: 1 hour (3600 seconds)
   - Works for export downloads
4. Both methods should:
   - Support mock mode (local development without S3)
   - Handle AWS credentials properly
   - Log operations for debugging
   - Throw descriptive errors if S3 configuration invalid

Files to modify:
- backend/src/common/s3/s3.service.ts - Add generatePresignedUploadUrl() method, verify getPresignedUrl()

Testing:
- Test presigned PUT URL generation
- Test presigned GET URL generation
- Test URL expiration
- Test mock mode (if applicable)
- Test error handling (invalid credentials, missing bucket, etc.)

Critical Rules:
- Presigned PUT URLs expire in 15 minutes (for uploads)
- Presigned GET URLs expire in 1 hour (for downloads)
- Content-Type validation prevents malicious file uploads
- Mock mode should work seamlessly for local development
```

---

#### 3.3: Files & Uploads Service

**Add:**
- S3 presigned URL generation
- File upload completion flow
- Attachment metadata storage

**Use:** Templates + `system_build_guide.md` Section 7.1.8, 8.1.4

**Endpoints:**
- `POST /api/v1/files/presign-upload`
- `POST /api/v1/files/complete-upload`
- `GET /api/v1/files/{attachmentId}`

**AI Prompt for Files & Uploads Service:**
I'm implementing the Files & Uploads Service for ResearchX.

Reference:
- docs/system_build_guide.md Section 7.1.8 (Files & Uploads Endpoints)
- docs/system_build_guide.md Section 8.1.4 (AWS S3)
- docs/Implementation_Architecture.md Step 14.5 (Files & Uploads Service)
- Existing S3 service with presigned upload + download support (see "AI Prompt for S3 Presigned URL Enhancement")

Goal:
Implement a minimal, production-grade file upload flow using S3 presigned URLs, with proper attachment metadata storage and authorization.

API Endpoints to build (NestJS, TypeScript):
1. POST /api/v1/files/presign-upload
2. POST /api/v1/files/complete-upload
3. GET  /api/v1/files/{attachmentId}

Assumptions:
- Backend: NestJS + TypeScript, Prisma for DB.
- There is an `attachments` table (from system_build_guide.md, Section 8.1.1) with at least:
  - id (UUID)
  - research_project_id (UUID)
  - kind (enum: 'user_upload' | 'export' | ...)
  - status (enum: 'pending' | 'completed' | 'failed')
  - file_name (string)
  - content_type (string)
  - size_bytes (bigint)
  - s3_key (string)
  - checksum (string, nullable)
  - created_by (user_id)
  - created_at / updated_at
- There is a JWT-based auth system already in place and a way to check that a user has access to a given research project (viewer/editor/owner).
- S3 bucket structure follows:
  researchx-prod-documents/
    ├── attachments/{research_id}/...

Use:
- NestJS Service + Controller patterns (you can follow the existing NestJS templates used elsewhere in the project).
- Existing `S3Service` with:
  - generatePresignedUploadUrl(key: string, contentType: string, expiresInSeconds?: number)
  - getPresignedUrl(key: string, expiresInSeconds?: number)

Detailed requirements:

1. Endpoint: POST /api/v1/files/presign-upload
   - Auth: Required (JWT).
   - Request body:
     {
       "research_project_id": "uuid",
       "file_name": "string",
       "content_type": "string",
       "size_bytes": number
     }
   - Behavior:
     a. Validate request body (Zod / class-validator):
        - research_project_id is valid UUID.
        - file_name is non-empty.
        - content_type is an allowed MIME type (e.g., pdf, png, jpeg, docx, etc.).
        - size_bytes is > 0 and below a configured max (e.g., 20 MB; make this configurable).
     b. Check that the authenticated user has at least viewer/editor/owner role on the specified research project.
     c. Generate an S3 key using the pattern:
        `attachments/{research_project_id}/{generated_uuid_or_safe_filename}`
        (Do NOT trust the raw file name for the key; sanitize or use a UUID.)
     d. Create a new `attachments` row with:
        - kind = 'user_upload'
        - status = 'pending'
        - research_project_id
        - file_name (original client file name)
        - content_type
        - size_bytes (expected)
        - s3_key
        - created_by = current user id
     e. Use S3Service.generatePresignedUploadUrl(...) to generate a presigned PUT URL:
        - expiry: 15 minutes (900 seconds)
        - enforce Content-Type in the signed request.
     f. Response:
        {
          "attachment_id": "uuid",
          "upload_url": "string",
          "upload_headers": {
            "Content-Type": "..."
          },
          "expires_in": 900
        }

2. Endpoint: POST /api/v1/files/complete-upload
   - Auth: Required (JWT).
   - Request body:
     {
       "attachment_id": "uuid",
       "checksum"?: "string"  // optional, e.g., SHA-256
     }
   - Behavior:
     a. Find the `attachments` row by id.
     b. Verify:
        - attachment exists.
        - status is currently 'pending' (idempotent: if already 'completed', just return the final state).
        - current user has access to the associated research project.
     c. (Optional but design for it): If checksum is provided:
        - Persist it to attachments.checksum.
        - Leave a clear TODO / extension point to hook in real checksum verification against S3 metadata later.
     d. Update status to 'completed' and set updated_at.
     e. Response:
        {
          "attachment_id": "uuid",
          "status": "completed"
        }

3. Endpoint: GET /api/v1/files/{attachmentId}
   - Auth: Required (JWT).
   - Path param: attachmentId (UUID).
   - Query param (optional): include_download_url=true|false (default false).
   - Behavior:
     a. Find `attachments` row by id.
     b. Check user has permission on associated research project.
     c. Return attachment metadata:
        {
          "attachment_id": "uuid",
          "research_project_id": "uuid",
          "kind": "user_upload" | "export" | ...,
          "status": "pending" | "completed" | "failed",
          "file_name": "string",
          "content_type": "string",
          "size_bytes": number,
          "checksum": "string | null",
          "created_by": "uuid",
          "created_at": "ISO timestamp"
        }
     d. If include_download_url=true and status='completed':
        - Use S3Service.getPresignedUrl(...) to generate a presigned GET URL (expiry: 1 hour).
        - Add:
          "download_url": "string",
          "download_expires_in": 3600

Security & validation rules:
- Enforce strict MIME whitelist for `content_type`.
- Enforce max file size at the API level (size_bytes) and design for an additional enforcement at upload-complete (e.g., using S3 object metadata later).
- Never expose raw S3 bucket name or internal keys to user beyond the necessary s3_key-derived URLs.
- Authorization:
  - All endpoints must ensure the user has access to the related research_project_id.
  - If attachment.research_project_id is null or for a different type of attachment, treat accordingly, but for MVP assume every user upload is tied to a research project.
- Do NOT store presigned URLs in the database.

Implementation details:
- Create/modify:
  - backend/src/modules/files/files.controller.ts
  - backend/src/modules/files/files.service.ts
  - Wire into existing NestJS module structure (e.g., FilesModule that imports PrismaModule, AuthModule, and S3 module).
- Follow the existing patterns from other modules (e.g., research controller/service) for:
  - DTOs
  - Guards (@UseGuards(JwtAuthGuard))
  - RBAC checks (roles/permissions).
- Use Prisma for all DB interactions.
- Use dependency injection for S3Service.

Error handling:
- 400:
  - Invalid request body, unsupported content_type, file too large.
- 401:
  - Missing/invalid JWT.
- 403:
  - User doesn't have access to the research project.
- 404:
  - Attachment not found.
- 409:
  - Attempt to complete-upload on an attachment in a terminal state incompatible with the request (e.g., failed and not designed for retry in MVP).
- 500:
  - Unexpected server/S3 errors (log and return generic error message).

Testing:
- Unit tests for FilesService:
  - presign-upload: successful path + auth failure + invalid MIME + size too large.
  - complete-upload: pending → completed, idempotent re-call, unauthorized user.
  - get attachment: metadata only, metadata + download_url, forbidden access.
- If possible, integration tests that:
  - Call presign-upload, simulate PUT to S3 (or mock), then call complete-upload.
  - Verify attachment is queryable via GET /api/v1/files/{attachmentId}.

Please generate the full NestJS implementation (controller, service, DTOs, module wiring, and Prisma usage) for this Files & Uploads Service according to the above requirements and existing project conventions.
---

#### 3.4: Remaining Expert Agents (Week 6)

**Add remaining agents:**
- Consumer Psychology AI
- Legal/Policy AI
- Marketing AI
- Risk Analysis AI
- OSINT AI (Premium+)

**Use:** Expert AI Agent Template (copy-paste, customize domain)

**Already implemented (do not duplicate):**
- `market_intelligence_ai` → MarketIntelligenceAgent
- `finance_ai` → FinanceAgent
- `engineering_ai` → EngineeringAgent

**Missing (implement following the same pattern):**
- `consumer_psychology_ai`
- `legal_policy_ai`
- `marketing_ai`
- `risk_analysis_ai`
- `osint_ai` (Premium+; restrict at task assignment/orchestration, not inside the agent class)

**AI Prompt for Remaining Expert Agents:**
```
I'm implementing the remaining Expert AI Agents for ResearchX. Three agents already exist; add the five missing ones using the exact same pattern.

Reference:
- docs/system_build_guide.md Section 3.1.2 (Expert AI Agents)
- docs/Implementation_Architecture.md Step 15 (Remaining Expert Agents)
- Existing implementations (DO NOT modify these, use as pattern only):
  - backend/src/modules/ai/agents/implementations/market-intelligence-agent.ts
  - backend/src/modules/ai/agents/implementations/finance-agent.ts
  - backend/src/modules/ai/agents/implementations/engineering-agent.ts
- backend/src/modules/ai/agents/agent.definitions.ts (definitions for ALL agents; use the constants for the missing ones)
- backend/src/modules/ai/agents/base/base-expert-agent.ts (extend BaseExpertAgent)
- backend/src/modules/ai/agents/agent-initializer.service.ts (wire new agents here)

Goal:
Implement the 5 missing agents so they are real LLM-powered agents instead of mocks. Each agent must follow the same structure as MarketIntelligenceAgent, FinanceAgent, and EngineeringAgent.

Missing agents and their definition constants (from agent.definitions.ts):
1. consumer_psychology_ai → CONSUMER_PSYCHOLOGY_AGENT
2. legal_policy_ai      → LEGAL_POLICY_AGENT
3. marketing_ai         → MARKETING_AGENT
4. risk_analysis_ai     → RISK_ANALYSIS_AGENT
5. osint_ai             → OSINT_AGENT (Premium+; tier enforcement is elsewhere, agent just implements execute)

Pattern for each agent (copy from market-intelligence-agent.ts and adapt):
1. Create file: backend/src/modules/ai/agents/implementations/<kebab-name>-agent.ts
   - Import BaseExpertAgent, TaskContext, ValidationResult, LLMAdapterService, and the agent definition constant.
   - Export class <PascalName>Agent extends BaseExpertAgent.
   - Constructor: super({ ...AGENT_DEFINITION, config: { temperature: 0.3, maxTokens: 8000, enableRetries: true, maxRetries: 3 } }, llmAdapter).
   - Implement exactly these 5 methods:
     - buildSystemPrompt(_context: TaskContext): string
       - Role and capabilities from definition; "Knowledge Sources:" list from this.knowledgeSources.
       - "Output Requirements:" with "Return ONLY valid, complete JSON" and a JSON schema matching outputSchema.result_data from the definition.
     - buildUserPrompt(context: TaskContext): string
       - Task name, research project title/description/industry/targetLocations/constraints; domain-specific requirements; "Return ... in JSON format."
     - parseResponse(content: string): Record<string, any>
       - cleanJsonResponse, validateAndFixJson, JSON.parse; ensure all result_data fields exist with safe defaults (empty arrays/objects, "Not available" for strings).
     - validateResponse(result: Record<string, any>): ValidationResult
       - Check required fields from outputSchema; push to errors[] or warnings[]; return { valid, errors, warnings }.
     - generateMarkdownReport(result: Record<string, any>, context: TaskContext): string
       - Sections matching outputSchema.markdown_sections; use result fields to fill each section; professional markdown.
2. Wire in agent-initializer.service.ts:
   - Import the new agent class.
   - Instantiate it with this.llmAdapter and push to the agents array (with the existing three).
   - Remove that agent id from the "remainingAgentDefs" filter so it is no longer created as a mock. Specifically: extend the filter to exclude consumer_psychology_ai, legal_policy_ai, marketing_ai, risk_analysis_ai, osint_ai once implemented (i.e. only agents that still have no implementation should remain in remainingAgentDefs and get mock executors).

File names and class names:
- consumer_psychology_ai → consumer-psychology-agent.ts → ConsumerPsychologyAgent
- legal_policy_ai        → legal-policy-agent.ts        → LegalPolicyAgent
- marketing_ai           → marketing-agent.ts           → MarketingAgent
- risk_analysis_ai       → risk-analysis-agent.ts       → RiskAnalysisAgent
- osint_ai               → osint-agent.ts               → OsintAgent

JSON output shape for each agent must match the result_data in agent.definitions.ts for that agent. Markdown sections must match markdown_sections. Use the existing three agents as the single source of truth for code style, error handling, and prompt wording (e.g. "CRITICAL: Return ONLY the JSON object, nothing else.").

Verification:
- All five new agent classes are registered in AgentInitializerService and no longer use the mock executor.
- Each agent returns result_data consistent with its outputSchema and a multi-section markdown report.
- Run the research flow with a project that assigns tasks to these agents and confirm they execute without falling back to the default mock.
```

---

#### 3.5: Collaboration Features (Week 7)

**Add:**
- Team invites (hashed tokens, single-use)
- Comments system with threading
- Activity feed
- WebSocket real-time updates

**Use:** Templates + `system_build_guide.md` Section 3.4, 5.2, 7.1.3, 7.2

**Key Implementation Details:**
- WebSocket authentication: JWT as query parameter
- Room naming: `research:{project_id}` for scoped broadcasts
- Redis Pub/Sub for cross-server WebSocket distribution
- Invite tokens: random, single-use, stored only as hashes

**AI Prompt for Collaboration Features:**
```
I'm implementing the Collaboration Features for ResearchX, including team management, comments, activity logging, and WebSocket real-time updates.

Reference:
- docs/system_build_guide.md Section 3.4 (Collaboration), Section 5.2 (Collaborative Editing Flow), Section 7.1.3 (Collaboration Endpoints), Section 7.2 (WebSocket Endpoints)
- docs/Implementation_Architecture.md Step 16 (Collaboration Features)
- backend/prisma/schema.prisma (TeamMember, ProjectInvite, Comment, ActivityLog models already exist)

Goal:
Implement a complete collaboration system with team invites, threaded comments, activity logging, and WebSocket-based real-time updates. All features must enforce RBAC and integrate with Redis Pub/Sub for cross-server distribution.

Assumptions:
- Backend: NestJS + TypeScript, Prisma for DB, Socket.io for WebSocket, Redis for Pub/Sub
- Database tables already exist: team_members, project_invites, comments, activity_log (see Prisma schema)
- JWT authentication system exists with user extraction from tokens
- RBAC system exists to check user roles on research projects (owner, editor, viewer, commenter)
- Redis client configured and available
- Email service exists for sending invite emails (enqueue to notifications:email queue)

API Endpoints to build (NestJS, TypeScript):
1. Team Management:
   - POST   /api/v1/research/{id}/invite
   - POST   /api/v1/research/invites/accept
   - POST   /api/v1/research/{id}/invites/{inviteId}/revoke
   - POST   /api/v1/research/{id}/invites/{inviteId}/resend
   - GET    /api/v1/research/{id}/members
   - PUT    /api/v1/research/{id}/members/{userId}/role
   - DELETE /api/v1/research/{id}/members/{userId}

2. Comments:
   - POST   /api/v1/research/{id}/comments
   - GET    /api/v1/research/{id}/comments
   - PUT    /api/v1/research/{id}/comments/{commentId}
   - DELETE /api/v1/research/{id}/comments/{commentId}

3. Activity Feed:
   - GET    /api/v1/research/{id}/activity

WebSocket Endpoints:
- WS /ws/research/{id}/progress        # Real-time progress updates (for research generation)
- WS /ws/research/{id}/collaboration   # Live collaboration events (comments, members, activity)
- WS /ws/notifications                 # User notifications (global)

Detailed Requirements:

=== PART 1: Team Invite System ===

1. POST /api/v1/research/{id}/invite
   - Auth: Required (JWT), user must be owner or editor
   - Request body:
     {
       "email": "string",
       "role": "editor" | "viewer" | "commenter"  // owner NOT allowed via invite
     }
   - Behavior:
     a. Validate: email format, role is valid (not 'owner'), user has permission (owner/editor)
     b. Check if user with email already exists in users table
     c. Check if user is already a team member (team_members table)
     d. Generate secure random token (32 bytes), hash with bcrypt (cost 12), store hash in project_invites.token_hash
     e. Create project_invites row:
        - research_project_id
        - email
        - role
        - invited_by = current user id
        - token_hash = bcrypt hash
        - status = 'pending'
        - expires_at = now() + 7 days
     f. Enqueue email job to notifications:email queue with:
        - to: email
        - subject: "Invitation to collaborate on [Research Title]"
        - body: Include invite link with plaintext token (before hashing, store it temporarily or generate URL-safe token)
        - Link format: {FRONTEND_URL}/invites/accept?token={plaintext_token}&invite_id={invite_id}
     g. Log activity: action='invited', details={email, role}
     h. Response:
        {
          "invite_id": "uuid",
          "email": "string",
          "role": "string",
          "expires_at": "ISO timestamp"
        }

2. POST /api/v1/research/invites/accept
   - Auth: Required (JWT) - user accepting must match invite email OR be logged in as that user
   - Request body:
     {
       "token": "string",  // plaintext token from email link
       "invite_id": "uuid"  // optional, helps lookup
     }
   - Behavior:
     a. Find project_invites row by invite_id (if provided) or search by token hash
     b. Hash provided token with bcrypt, compare with token_hash
     c. Validate: status='pending', expires_at > now(), token hash matches
     d. Check if user exists with email from invite (if not, user must register first - return 400 with message)
     e. Check if user is already team member (if yes, return 409 Conflict)
     f. Create/update team_members row:
        - research_project_id
        - user_id = user.id (from email lookup)
        - role = invite.role
        - invited_by = invite.invited_by
        - status = 'active'
     g. Update project_invites: status='accepted', accepted_at=now()
     h. Log activity: action='member_joined', details={user_id, role}
     i. Publish WebSocket event to collaboration room: { type: 'member:joined', data: {...} }
     j. Response:
        {
          "success": true,
          "research_project_id": "uuid",
          "role": "string"
        }

3. POST /api/v1/research/{id}/invites/{inviteId}/revoke
   - Auth: Required (JWT), user must be owner (only owners can revoke)
   - Behavior:
     a. Find project_invites row by id, verify research_project_id matches
     b. Verify user is owner of project
     c. Update status='revoked'
     d. Log activity: action='invite_revoked', details={invite_id, email}
     e. Response: { "success": true }

4. POST /api/v1/research/{id}/invites/{inviteId}/resend
   - Auth: Required (JWT), user must be owner
   - Behavior:
     a. Find project_invites row, verify status='pending' and not expired
     b. Generate NEW token, hash it, update token_hash
     c. Update expires_at = now() + 7 days
     d. Enqueue email job (same as invite creation)
     e. Log activity: action='invite_resent', details={invite_id, email}
     f. Response: { "success": true, "expires_at": "ISO timestamp" }

5. GET /api/v1/research/{id}/members
   - Auth: Required (JWT), user must have viewer+ role
   - Query params: ?page=1&limit=20
   - Behavior:
     a. Query team_members where research_project_id and status='active'
     b. Include user relation (name, email)
     c. Return paginated list:
        {
          "data": [
            {
              "user_id": "uuid",
              "email": "string",
              "name": "string",
              "role": "string",
              "joined_at": "ISO timestamp",
              "invited_by": "uuid | null"
            }
          ],
          "pagination": { "page": 1, "limit": 20, "total": 5 }
        }

6. PUT /api/v1/research/{id}/members/{userId}/role
   - Auth: Required (JWT), user must be owner (only owners can change roles)
   - Request body: { "role": "editor" | "viewer" | "commenter" }
   - Behavior:
     a. Find team_members row, verify research_project_id matches
     b. Verify current user is owner
     c. Cannot change owner role (if target user is owner, return 400)
     d. Update role
     e. Log activity: action='role_changed', details={user_id, old_role, new_role}
     f. Publish WebSocket event: { type: 'member:role_changed', data: {...} }
     g. Response: { "success": true, "role": "string" }

7. DELETE /api/v1/research/{id}/members/{userId}
   - Auth: Required (JWT), user must be owner
   - Behavior:
     a. Find team_members row, verify research_project_id matches
     b. Cannot remove owner (return 400)
     c. Cannot remove self (return 400)
     d. Update status='removed' (soft delete)
     e. Log activity: action='member_removed', details={user_id}
     f. Publish WebSocket event: { type: 'member:left', data: {...} }
     g. Response: { "success": true }

=== PART 2: Comments System ===

8. POST /api/v1/research/{id}/comments
   - Auth: Required (JWT), user must have commenter+ role
   - Request body:
     {
       "content": "string",
       "section_name": "string | null",  // Which MRP section (optional)
       "parent_comment_id": "uuid | null"  // For threading
     }
   - Behavior:
     a. Validate: content is non-empty, section_name exists if provided, parent_comment_id exists if provided
     b. Create comments row:
        - research_project_id
        - user_id = current user
        - content
        - section_name
        - parent_comment_id
        - is_resolved = false
     c. Log activity: action='commented', details={comment_id, section_name}
     d. Publish to Redis Pub/Sub channel: `collaboration:{research_project_id}`
        Message: { type: 'comment:created', data: { comment_id, user_id, content, section_name, parent_comment_id } }
     e. WebSocket gateway will broadcast to room `research:{research_project_id}`
     f. Response:
        {
          "comment_id": "uuid",
          "content": "string",
          "section_name": "string | null",
          "parent_comment_id": "uuid | null",
          "is_resolved": false,
          "created_at": "ISO timestamp",
          "user": { "id": "uuid", "name": "string", "email": "string" }
        }

9. GET /api/v1/research/{id}/comments
   - Auth: Required (JWT), user must have viewer+ role
   - Query params: ?section_name=string&page=1&limit=50
   - Behavior:
     a. Query comments where research_project_id and deleted_at IS NULL
     b. Filter by section_name if provided
     c. Order by created_at ASC
     d. Build threaded structure (parent comments with nested childComments array)
     e. Return:
        {
          "data": [
            {
              "comment_id": "uuid",
              "content": "string",
              "section_name": "string | null",
              "is_resolved": boolean,
              "created_at": "ISO timestamp",
              "updated_at": "ISO timestamp",
              "user": { "id": "uuid", "name": "string", "email": "string" },
              "childComments": [...]  // nested array
            }
          ],
          "pagination": { "page": 1, "limit": 50, "total": 10 }
        }

10. PUT /api/v1/research/{id}/comments/{commentId}
    - Auth: Required (JWT), user must own the comment OR be owner/editor
    - Request body:
      {
        "content": "string",
        "is_resolved": boolean  // optional
      }
    - Behavior:
      a. Find comment, verify research_project_id matches
      b. Verify user owns comment OR is owner/editor of project
      c. Update content and/or is_resolved
      d. Update updated_at timestamp
      e. Log activity: action='comment_updated', details={comment_id}
      f. Publish Redis Pub/Sub: { type: 'comment:updated', data: {...} }
      g. Response: Updated comment object

11. DELETE /api/v1/research/{id}/comments/{commentId}
    - Auth: Required (JWT), user must own comment OR be owner/editor
    - Behavior:
      a. Find comment, verify research_project_id matches
      b. Soft delete: set deleted_at = now()
      c. Log activity: action='comment_deleted', details={comment_id}
      d. Publish Redis Pub/Sub: { type: 'comment:deleted', data: { comment_id } }
      e. Response: { "success": true }

=== PART 3: Activity Feed ===

12. GET /api/v1/research/{id}/activity
    - Auth: Required (JWT), user must have viewer+ role
    - Query params: ?page=1&limit=50&action=string
    - Behavior:
      a. Query activity_log where research_project_id
      b. Filter by action if provided
      c. Order by created_at DESC (newest first)
      d. Include user relation (name, email) if user_id exists
      e. Return:
         {
           "data": [
             {
               "id": "uuid",
               "action": "string",
               "details": {},  // JSONB
               "created_at": "ISO timestamp",
               "user": { "id": "uuid", "name": "string", "email": "string" } | null
             }
           ],
           "pagination": { "page": 1, "limit": 50, "total": 100 }
         }

=== PART 4: WebSocket Implementation ===

13. WebSocket Gateway Setup (Socket.io)
    - Create: backend/src/modules/collaboration/gateways/collaboration.gateway.ts
    - Create: backend/src/modules/collaboration/gateways/progress.gateway.ts
    - Create: backend/src/modules/collaboration/gateways/notifications.gateway.ts
    - Use @nestjs/websockets, @nestjs/platform-socket.io

14. WebSocket Authentication Middleware
    - Extract JWT from query parameter: `?token=<jwt>`
    - Validate JWT, extract user
    - For research-specific rooms: verify user has viewer+ role on project
    - On failure: close connection with code 4001 (Unauthorized) or 4003 (Forbidden)

15. Room Management
    - Progress room: `research:{project_id}:progress`
    - Collaboration room: `research:{project_id}:collaboration`
    - Notifications room: `user:{user_id}:notifications`
    - On connection: join appropriate room(s)
    - On disconnect: leave rooms

16. Redis Pub/Sub Integration
    - Create: backend/src/modules/collaboration/services/redis-pubsub.service.ts
    - Subscribe to channels:
      - `collaboration:{research_project_id}` - collaboration events
      - `progress:{research_project_id}` - progress updates
      - `notifications:{user_id}` - user notifications
    - On message received: broadcast to WebSocket room
    - Use Redis client (ioredis or @nestjs/redis)

17. WebSocket Event Broadcasting
    - When comment created/updated/deleted: publish to Redis channel `collaboration:{research_project_id}`
    - When member joined/left/role_changed: publish to Redis channel `collaboration:{research_project_id}`
    - When activity logged: publish to Redis channel `collaboration:{research_project_id}` (if relevant)
    - Gateway receives from Redis, broadcasts to Socket.io room
    - Message format:
      {
        "type": "comment:created" | "comment:updated" | "comment:deleted" | "member:joined" | "member:left" | "member:role_changed" | "activity:new" | "progress_update",
        "research_id": "uuid",
        "data": {...},
        "timestamp": "ISO timestamp"
      }

18. Progress Updates WebSocket
    - Endpoint: WS /ws/research/{id}/progress
    - Room: `research:{project_id}:progress`
    - Events: `progress_update` (emitted by research workers)
    - Payload:
      {
        "type": "progress_update",
        "research_id": "uuid",
        "data": {
          "progress": 75,  // 0-100
          "current_stage": "string",
          "completed_sections": ["string"]
        },
        "timestamp": "ISO timestamp"
      }

19. Collaboration WebSocket
    - Endpoint: WS /ws/research/{id}/collaboration
    - Room: `research:{project_id}:collaboration`
    - Events: comment:created, comment:updated, comment:deleted, member:joined, member:left, member:role_changed, activity:new
    - Subscribe to Redis channel: `collaboration:{research_project_id}`

20. Notifications WebSocket
    - Endpoint: WS /ws/notifications
    - Room: `user:{user_id}:notifications`
    - Events: notification:new, notification:read
    - Subscribe to Redis channel: `notifications:{user_id}`

=== PART 5: Activity Logging Service ===

21. Create Activity Logger Service
    - File: backend/src/modules/collaboration/services/activity-logger.service.ts
    - Method: logActivity(researchProjectId: string, userId: string | null, action: string, details: Record<string, any>)
    - Behavior:
      a. Create activity_log row
      b. If action is collaboration-related (comment, member, invite), publish to Redis Pub/Sub
      c. Return created activity log

=== Files to Create/Modify ===

Services:
- backend/src/modules/collaboration/services/team-invite.service.ts
- backend/src/modules/collaboration/services/team-member.service.ts
- backend/src/modules/collaboration/services/comment.service.ts
- backend/src/modules/collaboration/services/activity-logger.service.ts
- backend/src/modules/collaboration/services/redis-pubsub.service.ts

Controllers:
- backend/src/modules/collaboration/team-management.controller.ts
- backend/src/modules/collaboration/comments.controller.ts
- backend/src/modules/collaboration/activity.controller.ts

Gateways:
- backend/src/modules/collaboration/gateways/collaboration.gateway.ts
- backend/src/modules/collaboration/gateways/progress.gateway.ts
- backend/src/modules/collaboration/gateways/notifications.gateway.ts

DTOs:
- Create DTOs for all request/response bodies (use class-validator)

Module:
- backend/src/modules/collaboration/collaboration.module.ts

=== Security & Validation Rules ===

- Invite tokens: Generate 32-byte random, hash with bcrypt (cost 12), store ONLY hash in DB
- Token expiration: 7 days for invites
- RBAC enforcement:
  - Owner: Can invite, revoke invites, change roles, remove members, delete any comment
  - Editor: Can invite, edit/delete own comments
  - Viewer: Can view members, comments, activity
  - Commenter: Can create/edit/delete own comments
- WebSocket: Validate JWT on connection, verify project access, close on invalid auth
- Soft delete: Comments use deleted_at, team members use status='removed'
- Activity logging: Log all significant actions (invite, accept, role change, comment CRUD, member remove)

=== Error Handling ===

- 400: Invalid request body, invalid role, cannot remove owner, cannot change owner role
- 401: Missing/invalid JWT
- 403: User doesn't have required role
- 404: Research project, invite, comment, or member not found
- 409: User already team member, invite already accepted
- 500: Database errors, Redis errors (log and return generic error)

=== Integration Points ===

- Email service: Enqueue to notifications:email queue for invite emails
- Redis Pub/Sub: Publish collaboration events, gateway subscribes and broadcasts
- Activity logger: Call from all endpoints that perform actions
- WebSocket: Broadcast events after DB operations complete successfully

=== Testing Considerations ===

- Unit tests for each service method
- Integration tests for API endpoints
- WebSocket connection/auth tests
- Redis Pub/Sub integration tests
- Activity logging verification
- RBAC enforcement tests

Please generate the complete NestJS implementation following these requirements and existing project patterns.
```

---

#### 3.6: Billing & Subscriptions (Week 8)

**Add:**
- Billing provider abstraction (FakeProvider for dev, StripeProvider for production)
- Subscription management endpoints
- Tier enforcement middleware
- Usage limits (researches/month, chat messages/project)
- Webhook handling with idempotency
- Retention policy scheduling

**Use:** Templates + `system_build_guide.md` Section 3.2.3, 7.1.7, 8.3.2, 9.1.3

**Key Implementation Details:**
- Provider abstraction: `BillingProvider` interface with Fake (dev) and Stripe (prod) implementations, selected via `BILLING_PROVIDER` env var
- Webhook signature verification using `stripe-signature` header (Stripe mode) or dev-only simulation endpoint (Fake mode)
- Idempotency: check `stripe_events.stripe_event_id` before processing
- Tier enforcement: check subscription tier (cached in Redis 1hr), enforce limits, return 403 with upgrade prompt
- On subscription change: revoke all refresh tokens to force re-auth with updated tier claim
- Retention periods: Free (7d), Basic (6mo), Premium (2y), Enterprise (custom)
- Usage tracking derived from existing tables (`research_projects`, `chat_messages`)

**AI Prompt for Billing & Subscriptions:**
```
I'm implementing the Billing & Subscriptions module for ResearchX, including a billing provider abstraction layer, subscription management, tier enforcement, webhook handling, and retention policy scheduling.

Reference:
- docs/system_build_guide.md Section 3.2.3 (Subscription Management), Section 7.1.7 (Billing Endpoints), Section 8.3.2 (Data Retention Policy), Section 9.1.3 (Session Management - tier change handling)
- docs/Implementation_Architecture.md Step 17 (Billing & Subscriptions, lines 1072-1150)
- backend/prisma/schema.prisma (Subscription and StripeEvent models already exist)
- backend/src/modules/auth/auth.service.ts (JwtPayload includes `tier` claim, refresh token family revocation exists)
- backend/src/common/queues/retention.queue.ts (RetentionQueue already exists)
- backend/src/common/queues/queue-names.ts (RETENTION_CLEANUP queue name exists)
- backend/src/common/redis/redis.service.ts (RedisService exists for caching)

Goal:
Implement a complete billing module using a clean provider abstraction layer (Dependency Inversion) so that a FakeProvider handles all subscription operations during development (no Stripe API key needed), and a StripeProvider can be activated later by changing a single environment variable (`BILLING_PROVIDER=fake` to `BILLING_PROVIDER=stripe`). Both providers must satisfy the same interface. Business logic (tier enforcement, usage limits, webhook processing) must be provider-agnostic.

Assumptions:
- Backend: NestJS + TypeScript, Prisma for DB, BullMQ for queues, Redis for caching
- Database tables already exist: `subscriptions` (with tier, status, stripe_customer_id, stripe_subscription_id, current_period_start, current_period_end, cancel_at_period_end), `stripe_events` (with stripe_event_id unique, type, payload JSONB, processed_at, processing_error)
- JWT auth system exists with `tier` in JwtPayload (see auth.service.ts)
- Auth service has method `revokeAllRefreshTokens(userId: string)` to revoke all refresh tokens for a user (sets revokedAt on all non-revoked tokens)
- RetentionQueue already exists at backend/src/common/queues/retention.queue.ts
- RedisService exists for caching operations (get, set, delete with TTL)
- RBAC guards exist (JwtAuthGuard, RolesGuard)

=== PART 1: Billing Provider Abstraction Layer ===

1. Create interface: backend/src/modules/billing/interfaces/billing-provider.interface.ts
   - BillingProvider interface with methods:
     a. createSubscription(userId: string, tier: string, options?: { trialDays?: number }): Promise<SubscriptionResult>
     b. updateSubscription(subscriptionId: string, newTier: string): Promise<SubscriptionResult>
     c. cancelSubscription(subscriptionId: string, cancelAtPeriodEnd?: boolean): Promise<CancelResult>
     d. getSubscription(subscriptionId: string): Promise<SubscriptionDetails>
     e. getInvoices(customerId: string, limit?: number): Promise<Invoice[]>
     f. constructWebhookEvent(rawBody: Buffer, signature: string): Promise<WebhookEvent>
   - Define result types:
     - SubscriptionResult: { providerId: string, customerId: string, tier: string, status: string, currentPeriodStart: Date, currentPeriodEnd: Date }
     - CancelResult: { success: boolean, cancelAtPeriodEnd: boolean, cancelAt?: Date }
     - SubscriptionDetails: { providerId: string, customerId: string, tier: string, status: string, currentPeriodStart: Date, currentPeriodEnd: Date, cancelAtPeriodEnd: boolean }
     - Invoice: { id: string, amount: number, currency: string, status: string, createdAt: Date, pdfUrl?: string }
     - WebhookEvent: { id: string, type: string, data: Record<string, any> }
   - Use injection token: export const BILLING_PROVIDER = Symbol('BILLING_PROVIDER')

2. Create: backend/src/modules/billing/providers/fake-billing.provider.ts
   - Implements BillingProvider interface
   - Purpose: Full subscription lifecycle simulation for development without external API calls
   - Implementation:
     a. createSubscription: Generate fake IDs (fake_sub_{uuid}, fake_cust_{uuid}), set period start=now, period end=now+30d, return success
     b. updateSubscription: Accept any tier change, return updated result with new tier
     c. cancelSubscription: Return success with cancelAtPeriodEnd flag
     d. getSubscription: Return SubscriptionDetails from the provided subscriptionId (look up in-memory or accept that BillingService handles DB lookup; FakeProvider just returns a plausible SubscriptionDetails object with the given ID)
     e. getInvoices: Return mock invoice array (2-3 sample invoices with realistic data)
     f. constructWebhookEvent: Parse rawBody as JSON directly (no signature verification in dev mode), return WebhookEvent
   - Configurable behavior via environment:
     - FAKE_BILLING_FAIL_RATE=0 (0-100, percentage of operations that simulate failure, default 0)
   - Log all operations with [FakeBillingProvider] prefix for dev visibility

3. Create: backend/src/modules/billing/providers/stripe-billing.provider.ts
   - Implements BillingProvider interface
   - Structure only (no real Stripe API key needed for now)
   - Implementation:
     a. Constructor: Initialize Stripe SDK with STRIPE_SECRET_KEY env var (throw clear error if not set when provider is active)
     b. createSubscription: Use Stripe SDK to create customer + subscription (price ID mapped from tier via config)
     c. updateSubscription: Use Stripe SDK to update subscription item with new price
     d. cancelSubscription: Use Stripe SDK to update subscription with cancel_at_period_end
     e. getSubscription: Use Stripe SDK to retrieve subscription
     f. getInvoices: Use Stripe SDK to list invoices for customer
     g. constructWebhookEvent: Use stripe.webhooks.constructEvent(rawBody, signature, STRIPE_WEBHOOK_SECRET)
   - Map tiers to Stripe price IDs via config:
     - STRIPE_PRICE_BASIC, STRIPE_PRICE_PREMIUM, STRIPE_PRICE_ENTERPRISE env vars
   - All methods have complete structure with clear intent; ready to activate with real API keys

4. Create: backend/src/modules/billing/billing.module.ts
   - Dynamic provider selection based on BILLING_PROVIDER env var:
     a. If 'stripe': provide BILLING_PROVIDER token with StripeBillingProvider
     b. If 'fake' or undefined: provide BILLING_PROVIDER token with FakeBillingProvider
   - Use NestJS custom provider with useFactory pattern
   - Import: PrismaModule, AuthModule (for token revocation), RedisModule, NotificationQueue (for invoice.payment_failed emails)
   - Providers: BillingService, WebhookService, BillingSchedulerService, RetentionQueue, NotificationQueue, TierEnforcementGuard, UsageLimitGuard
   - Export: BillingService, TierEnforcementGuard, UsageLimitGuard
   - Register BillingModule in backend/src/app.module.ts imports array

=== PART 2: Billing Service (Provider-Agnostic Business Logic) ===

5. Create: backend/src/modules/billing/services/billing.service.ts
   - Inject: @Inject(BILLING_PROVIDER) private readonly billingProvider: BillingProvider
   - Also inject: PrismaService, RedisService, AuthService (for token revocation), RetentionQueue, Logger
   - Methods:

     a. async subscribe(userId: string, tier: string): Promise<SubscriptionResponse>
        - Validate tier is one of: basic, premium, enterprise (free users don't subscribe)
        - Check user doesn't already have an active subscription for this tier
        - Call billingProvider.createSubscription(userId, tier)
        - Upsert subscriptions table:
          - user_id, tier, status='active'
          - stripe_customer_id = result.customerId
          - stripe_subscription_id = result.providerId
          - current_period_start, current_period_end from result
        - Revoke all user refresh tokens (force re-auth with new tier in JWT)
        - Invalidate Redis tier cache: redisService.delete(`user:${userId}:tier`)
        - Return subscription details

     b. async updateSubscription(userId: string, newTier: string): Promise<SubscriptionResponse>
        - Find active subscription for user
        - Validate tier change is valid (not same tier, not downgrade to free via this endpoint)
        - Call billingProvider.updateSubscription(subscription.stripeSubscriptionId, newTier)
        - Update subscriptions table with new tier, period dates
        - Revoke all user refresh tokens
        - Invalidate Redis tier cache
        - Return updated subscription

     c. async cancelSubscription(userId: string): Promise<CancelResponse>
        - Find active subscription for user
        - Call billingProvider.cancelSubscription(subscription.stripeSubscriptionId, true)
        - Update subscriptions table: cancel_at_period_end=true
        - Do NOT immediately downgrade (enforce at period end via webhook)
        - Return cancellation confirmation with period end date

     d. async getSubscription(userId: string): Promise<SubscriptionResponse>
        - Query subscriptions table for user
        - If no subscription found, return free tier defaults
        - Return subscription details

     e. async getInvoices(userId: string, limit?: number): Promise<Invoice[]>
        - Find subscription for user
        - Call billingProvider.getInvoices(subscription.stripeCustomerId, limit || 10)
        - Return invoice list

     f. async getUserTier(userId: string): Promise<{ tier: string, limits: TierLimits }>
        - Check Redis cache first: key `user:${userId}:tier`, TTL 1 hour
        - On cache miss: query subscriptions table, determine effective tier
        - If no active subscription: tier = 'free'
        - Cache result in Redis (1 hour TTL)
        - Return tier + limits from TIER_LIMITS constant

=== PART 3: Webhook Handler ===

6. Create: backend/src/modules/billing/services/webhook.service.ts
   - Inject: @Inject(BILLING_PROVIDER) billingProvider, PrismaService, BillingService, NotificationQueue, Logger
   - Method: async handleWebhook(rawBody: Buffer, signature: string): Promise<void>
     - Step 1: Construct event using billingProvider.constructWebhookEvent(rawBody, signature)
     - Step 2: Idempotency check - query stripe_events table by event.id
       - If found and processedAt is not null: skip (already processed), return
       - If found and processedAt is null: retry processing
     - Step 3: Store event in stripe_events table:
       - stripe_event_id = event.id
       - type = event.type
       - payload = event.data (JSONB)
       - received_at = now()
     - Step 4: Process by event type:
       a. 'checkout.session.completed': Extract customer ID, subscription ID, tier from metadata, create/update subscription record
       b. 'customer.subscription.updated': Extract new tier/status, update subscription record, revoke refresh tokens, invalidate tier cache
       c. 'customer.subscription.deleted': Set subscription status='cancelled', tier='free', revoke refresh tokens, invalidate tier cache
       d. 'invoice.payment_failed': Set subscription status='past_due', send notification email via NotificationQueue
     - Step 5: Update stripe_events row: set processed_at = now()
     - Step 6: On processing error: set processing_error = error.message, do NOT throw (return 200 to prevent Stripe retries for permanent failures, but DO throw for transient errors)

7. Dev-only webhook simulation endpoint (FakeProvider mode only):
   - POST /api/v1/billing/webhooks/simulate (guarded by NODE_ENV !== 'production')
   - Request body: { type: string, data: Record<string, any> }
   - Generates a fake webhook event with unique ID
   - Passes through the same handleWebhook logic
   - Enables full testing of webhook processing, idempotency, and tier changes without Stripe

=== PART 4: Billing Controller ===

8. Create: backend/src/modules/billing/billing.controller.ts
   - All endpoints require JWT authentication (JwtAuthGuard)
   - Endpoints:

     a. POST /api/v1/billing/subscribe
        - Auth: Required (JWT)
        - Request body: { tier: 'basic' | 'premium' | 'enterprise' }
        - Call billingService.subscribe(userId, tier)
        - Response: { subscription_id, tier, status, current_period_end }

     b. PUT /api/v1/billing/update
        - Auth: Required (JWT)
        - Request body: { tier: 'basic' | 'premium' | 'enterprise' }
        - Call billingService.updateSubscription(userId, tier)
        - Response: { subscription_id, tier, status, current_period_end }

     c. POST /api/v1/billing/cancel
        - Auth: Required (JWT)
        - Call billingService.cancelSubscription(userId)
        - Response: { success: true, cancel_at_period_end: true, effective_date: ISO timestamp }

     d. GET /api/v1/billing/subscription
        - Auth: Required (JWT)
        - Call billingService.getSubscription(userId)
        - Response: { tier, status, current_period_start, current_period_end, cancel_at_period_end, limits: TierLimits }

     e. GET /api/v1/billing/invoices
        - Auth: Required (JWT)
        - Query params: ?limit=10
        - Call billingService.getInvoices(userId, limit)
        - Response: { data: Invoice[], total: number }

     f. POST /api/v1/billing/webhooks/stripe
        - Auth: NONE (Stripe calls this directly)
        - CRITICAL: Use raw body parser (do NOT parse JSON before signature verification)
        - Pass rawBody (Buffer) + stripe-signature header to webhookService.handleWebhook()
        - Return 200 on success, 400 on invalid signature
        - Apply NestJS @RawBody() decorator or configure raw body middleware for this route only

     g. POST /api/v1/billing/webhooks/simulate (dev-only, see Part 3 item 7)

=== PART 5: Tier Enforcement Guard & Middleware ===

9. Create: backend/src/modules/billing/guards/tier-enforcement.guard.ts
   - Implements NestJS CanActivate
   - Custom decorator: @RequireTier(...tiers: string[]) - sets required tiers in metadata
   - Custom decorator: @RequireFeature(feature: string) - for feature-level gating
   - Guard logic:
     a. Extract user ID from JWT payload (request.user.sub)
     b. Call billingService.getUserTier(userId) (uses Redis cache)
     c. If @RequireTier is set: check user tier is in allowed list
     d. If @RequireFeature is set: check feature is available for user's tier
     e. On failure: throw ForbiddenException with body:
        {
          "statusCode": 403,
          "message": "This feature requires a higher subscription tier",
          "error": "Tier Limit Exceeded",
          "current_tier": "free",
          "required_tier": "basic",
          "upgrade_url": "/billing/subscribe"
        }

10. Create: backend/src/modules/billing/guards/usage-limit.guard.ts
    - Implements NestJS CanActivate
    - Custom decorators:
      - @CheckResearchLimit() - enforces monthly research submission limit
      - @CheckChatLimit() - enforces per-project chat message limit
    - Guard logic for research limit:
      a. Get user tier via billingService.getUserTier(userId)
      b. Count research_projects created by user in current calendar month (query Prisma: where owner_id and created_at >= start of month)
      c. Compare against tier limit: Free=1, Basic=5, Premium=unlimited, Enterprise=custom
      d. On exceeded: throw ForbiddenException with usage details and upgrade prompt
    - Guard logic for chat limit:
      a. Get user tier
      b. Extract research_project_id from route params
      c. Count chat_messages for this user + project (query Prisma)
      d. Compare against tier limit: Free=50, Basic=500, Premium=5000, Enterprise=unlimited
      e. On exceeded: throw ForbiddenException with usage details and upgrade prompt

11. Define tier limits constant: backend/src/modules/billing/constants/tier-limits.ts
    - Export TIER_LIMITS:
      {
        free:       { researches_per_month: 1,  chat_messages_per_project: 50,    retention_days: 7,    collaboration: false, monitoring: false },
        basic:      { researches_per_month: 5,  chat_messages_per_project: 500,   retention_days: 180,  collaboration: false, monitoring: false },
        premium:    { researches_per_month: -1, chat_messages_per_project: 5000,  retention_days: 730,  collaboration: true,  monitoring: true  },
        enterprise: { researches_per_month: -1, chat_messages_per_project: -1,    retention_days: -1,   collaboration: true,  monitoring: true  }
      }
    - (-1 means unlimited)

=== PART 6: Retention Policy Scheduling ===

12. Integrate retention scheduling into billing module:
    - On subscription creation/change: store retention_days from TIER_LIMITS in subscription context
    - Schedule daily retention cleanup job using RetentionQueue (already exists):
      - Create a BillingScheduler service (implements OnModuleInit)
      - On module init: schedule a repeatable BullMQ job on retention-cleanup queue
        - Cron: '0 3 * * *' (daily at 3 AM)
        - Job data: { mode: 'batch', tiers: ['free', 'basic', 'premium'] }
      - This job will be processed by the retention cleanup worker (Step 19 / Section 3.8 - separate implementation)
      - The billing module only SCHEDULES the job, does not process it

=== FILES TO CREATE ===

Interfaces:
- backend/src/modules/billing/interfaces/billing-provider.interface.ts

Providers:
- backend/src/modules/billing/providers/fake-billing.provider.ts
- backend/src/modules/billing/providers/stripe-billing.provider.ts

Services:
- backend/src/modules/billing/services/billing.service.ts
- backend/src/modules/billing/services/webhook.service.ts
- backend/src/modules/billing/services/billing-scheduler.service.ts

Controllers:
- backend/src/modules/billing/billing.controller.ts

Guards:
- backend/src/modules/billing/guards/tier-enforcement.guard.ts
- backend/src/modules/billing/guards/usage-limit.guard.ts

Decorators:
- backend/src/modules/billing/decorators/require-tier.decorator.ts
- backend/src/modules/billing/decorators/require-feature.decorator.ts
- backend/src/modules/billing/decorators/check-research-limit.decorator.ts
- backend/src/modules/billing/decorators/check-chat-limit.decorator.ts

Constants:
- backend/src/modules/billing/constants/tier-limits.ts

DTOs:
- backend/src/modules/billing/dto/subscribe.dto.ts (tier: enum)
- backend/src/modules/billing/dto/update-subscription.dto.ts (tier: enum)
- backend/src/modules/billing/dto/simulate-webhook.dto.ts (type: string, data: object)

Module:
- backend/src/modules/billing/billing.module.ts

=== ENVIRONMENT VARIABLES ===

Required:
- BILLING_PROVIDER=fake (or 'stripe' for production)

Required for Stripe mode only:
- STRIPE_SECRET_KEY=sk_...
- STRIPE_WEBHOOK_SECRET=whsec_...
- STRIPE_PRICE_BASIC=price_...
- STRIPE_PRICE_PREMIUM=price_...
- STRIPE_PRICE_ENTERPRISE=price_...

Optional (Fake mode):
- FAKE_BILLING_FAIL_RATE=0

=== RAW BODY HANDLING FOR WEBHOOKS ===

Critical: Stripe webhook signature verification requires the raw, unparsed request body.
- Configure NestJS to preserve raw body for the webhook route only
- Options:
  a. Use a NestJS middleware that saves rawBody on the request object for routes matching /billing/webhooks/*
  b. Or configure the global NestJS body parser to save raw bodies (less preferred, adds overhead to all routes)
- The webhook controller endpoint must access the raw Buffer, NOT the parsed JSON

=== INTEGRATION WITH EXISTING AUTH SYSTEM ===

- On subscription create/update/cancel (when tier changes):
  1. Revoke all refresh tokens for the user: call authService.revokeAllRefreshTokens(userId) (sets revokedAt=now() on all non-revoked tokens for that user)
  2. Invalidate Redis tier cache: redisService.delete(`user:${userId}:tier`)
  3. On next login/refresh, the JWT will include the updated tier claim
- The JwtPayload interface (in auth.service.ts) already includes `tier: string`
- The auth service already reads tier from subscriptions table when generating JWTs

=== ERROR HANDLING ===

- 400: Invalid tier value, invalid webhook signature, malformed request body
- 401: Missing/invalid JWT (handled by JwtAuthGuard)
- 403: Tier limit exceeded (with upgrade prompt in response body)
- 404: Subscription not found (for update/cancel when user has no subscription)
- 409: Already subscribed to this tier, duplicate webhook event (handled silently)
- 500: Provider errors (log and return generic error), database errors

=== SECURITY RULES ===

- Webhook endpoint: NO JWT auth (Stripe calls directly), but MUST verify stripe-signature header (Stripe mode) or accept any request (Fake mode, non-production only)
- Simulate endpoint: MUST be disabled in production (check NODE_ENV)
- All other endpoints: Require JWT authentication
- Tier cache TTL: 1 hour (balance between freshness and performance)
- On tier change: immediate token revocation ensures no stale tier claims persist

=== TESTING CONSIDERATIONS ===

- Unit tests for BillingService (mock BillingProvider)
- Unit tests for FakeBillingProvider (verify subscription lifecycle)
- Unit tests for WebhookService (idempotency, event processing)
- Integration tests for all billing endpoints
- Tier enforcement guard tests (mock tier lookup, verify 403 responses)
- Usage limit guard tests (mock counts, verify limit enforcement)
- Webhook idempotency test (send same event twice, verify processed once)

Please generate the complete NestJS implementation following these requirements and existing project patterns.
```

---

#### 3.7: Chat (RAG) & Monitoring (Week 9)

**Add:**
- Pinecone integration
- Embedding generation worker
- RAG chat endpoint
- Monitoring workers
- Alert system
- Weekly digests

**Use:** Templates + `system_build_guide.md` Section 4.1.8, 4.1.12, 5.4, 7.1.5, 7.1.6, 8.1.3

**Key Implementation Details:**
- Chunking: section-based, 1000 tokens max, 50 token overlap
- Embedding: OpenAI `text-embedding-3-small` (1536 dimensions)
- Retrieval: top-k=3-5, cosine similarity
- Chat: GPT-4 with temperature 0.3 (for factual accuracy)
- Monitoring: Playwright for dynamic sites, Cheerio for static
- Store chunk metadata in `mrp_chunks` table, vectors in Pinecone
- Weekly digests: schedule `digests:weekly` job (cron: every Monday)

**New Job Queues:**
- `embeddings:generate` - Chunk and embed MRP content
- `monitoring:scrape` - Web scraping tasks
- `digests:weekly` - Weekly alert digests
- `notifications:email` - Email delivery

**AI Prompt for Chat (RAG) & Monitoring:**
```
I'm implementing the Chat (RAG) & Monitoring system for ResearchX, including RAG-powered chat, embedding generation, monitoring workers, alert system, and weekly digests.

Reference:
- docs/system_build_guide.md Section 4.1.8 (AI Research Assistant), Section 4.1.12 (Live Market Monitoring), Section 5.4 (AI Chat Flow), Section 7.1.5 (AI Chat Assistant Endpoints), Section 7.1.6 (Monitoring Endpoints), Section 8.1.3 (Pinecone Integration)
- docs/Implementation_Architecture.md Step 18 (Chat RAG & Monitoring, lines 1148-1221)
- backend/prisma/schema.prisma (ChatMessage, MrpChunk, MonitoringConfig, MonitoringAlert models already exist)
- backend/src/common/queues/embeddings.queue.ts (queue already exists, needs worker)
- workers/monitoring-worker/src/index.ts (skeleton exists, needs full implementation)

Goal:
Implement a complete RAG chat system and monitoring infrastructure. The RAG system enables context-aware Q&A about research reports using semantic search. The monitoring system tracks competitors, regulatory changes, and market trends with automated alerts and weekly digests.

Assumptions:
- Backend: NestJS + TypeScript, Prisma for DB, BullMQ for queues, Pinecone for vectors
- Database tables already exist: chat_messages, mrp_chunks, monitoring_configs, monitoring_alerts, report_versions (see Prisma schema)
- JWT authentication system exists with user extraction from tokens
- RBAC system exists to check user roles on research projects
- LLMAdapterService exists with embed() method for embeddings (text-embedding-3-small) and chat() method (GPT-4)
- Pinecone client configured and available (environment variables: PINECONE_API_KEY, PINECONE_ENVIRONMENT, PINECONE_INDEX_NAME)
- Email service exists for sending notifications (enqueue to notifications-email queue)
- Redis/BullMQ connection configured (use createConnection() from @workers/shared/redis)
- Playwright and Cheerio available for web scraping
- Queue names use hyphens (embeddings-generate, monitoring-scrape, digests-weekly, notifications-email) - add missing ones to QUEUE_NAMES

Components to Build:

=== PART 1: Embedding Generation Worker ===

1. Create: workers/embeddings-worker/src/index.ts
   - Use BullMQ Worker Template pattern (similar to workers/research-worker)
   - Consume from `embeddings-generate` queue (note: hyphen, not colon - matches QUEUE_NAMES.EMBEDDINGS_GENERATE)
   - Job data structure:
     {
       "researchProjectId": "uuid",
       "reportVersionId": "uuid",  // UUID reference to ReportVersion record (not version number)
       "content": "string (full MRP markdown content)",
       "sections": [{ "name": "string", "content": "string", "index": number }]
     }

2. Create: workers/embeddings-worker/src/processors/embeddings.processor.ts
   - Function: processEmbeddings(job: Job)
   - Steps:
     a. Extract job data (researchProjectId, reportVersionId, content, sections)
     b. Verify ReportVersion exists in database (query by reportVersionId)
     c. Chunk content using section-based strategy:
        - Each section = 1 chunk (max 1000 tokens)
        - 50 token overlap between chunks
        - Preserve section metadata (name, index)
     d. For each chunk:
        - Generate embedding using LLMAdapterService.embed() with model 'text-embedding-3-small'
        - Create Pinecone vector ID: `mrp:{researchProjectId}:v{reportVersionId}:chunk:{chunkIndex}`
        - Store metadata in mrp_chunks table (Prisma schema fields):
          - research_project_id (UUID)
          - report_version_id (UUID) - reference to ReportVersion
          - section_name (string)
          - chunk_index (integer)
          - content (text)
          - pinecone_vector_id (string) - store the vector ID for reference
          - created_at (timestamp)
        - Store vector in Pinecone:
          - Index: PINECONE_INDEX_NAME (from env var)
          - Vector ID: `mrp:{researchProjectId}:v{reportVersionId}:chunk:{chunkIndex}`
          - Vector: embedding array (1536 dimensions from text-embedding-3-small)
          - Metadata: { research_project_id, report_version_id, chunk_index, section_name }
     e. Clean up old vectors for this research project (if this is not the first version):
        - Query Pinecone for vectors matching metadata filter: { research_project_id: researchProjectId }
        - Delete vectors from previous report versions (exclude current reportVersionId)
        - Also delete corresponding mrp_chunks records for old versions
     f. Update job progress (use progress helper from workers/shared)
     g. Return: { chunksCreated: number, vectorsStored: number }

3. Wire up worker:
   - Import processor in workers/embeddings-worker/src/index.ts
   - Create Worker instance consuming 'embeddings-generate' queue (matches QUEUE_NAMES.EMBEDDINGS_GENERATE)
   - Set concurrency: 2 (embedding generation is CPU-bound)
   - Handle job events (completed, failed, progress)
   - Use createConnection() from @workers/shared/redis for Redis connection

=== PART 2: Chat Service (RAG) ===

4. Create: backend/src/modules/chat/chat.module.ts
   - Import: PrismaModule, LLMAdapterModule, PineconeModule (create if needed)
   - Export: ChatService, ChatController

5. Create: backend/src/modules/chat/services/chat.service.ts
   - Dependencies: PrismaService, LLMAdapterService, PineconeService
   - Methods:
     a. async sendMessage(researchProjectId: string, userId: string, message: string): Promise<ChatResponse>
        - Validate: research project exists, user has access (viewer+), tier allows chat (check chat message count)
        - Check if embeddings exist (query mrp_chunks for researchProjectId)
        - If no chunks exist, return error: "Report embeddings not ready. Please wait for processing."
        - Generate query embedding using LLMAdapterService.embed(message)
        - Query Pinecone:
          - Index: PINECONE_INDEX_NAME
          - Query vector: embedding
          - Top-k: 5
          - Filter: { research_project_id: researchProjectId }
          - Include metadata: true
        - Retrieve chunk contents from mrp_chunks table using chunk IDs from Pinecone results
        - Build RAG prompt:
          - System: "You are a research assistant. Answer questions based ONLY on the provided research report context. Cite sources using [Section: X] format."
          - User: "Context:\n{chunk1}\n\n{chunk2}\n\n...\n\nQuestion: {message}"
        - Call LLMAdapterService.chat() with GPT-4, temperature: 0.3
        - Extract citations from response (look for [Section: X] patterns)
        - Save message to chat_messages table:
          - research_project_id
          - user_id
          - role: 'user'
          - content: message
          - created_at
        - Save assistant response:
          - research_project_id
          - user_id
          - role: 'assistant'
          - content: response (include citations in content text as [Section: X] format)
          - tokens_used: optional, if available from LLM response
          - created_at
          - Note: Citations are embedded in content text, not stored as separate JSON field (ChatMessage schema doesn't have citations field)
        - Return: { message: response, citations: [...] }
        - Enforce tier limits: increment message count, check against tier limits (Free: 50, Basic: 500, Premium: 5000)

     b. async getChatHistory(researchProjectId: string, userId: string, page: number = 1, limit: number = 50): Promise<PaginatedChatHistory>
        - Query chat_messages where research_project_id and user_id
        - Order by created_at DESC
        - Paginate
        - Return: { data: ChatMessage[], pagination: { page, limit, total } }

     c. async clearChatHistory(researchProjectId: string, userId: string): Promise<void>
        - Delete all chat_messages where research_project_id and user_id
        - Return success

6. Create: backend/src/modules/chat/controllers/chat.controller.ts
   - Endpoints:
     a. POST /api/v1/research/{id}/chat
        - Auth: Required (JWT)
        - RBAC: viewer+ role
        - Request body: { message: string }
        - Call chatService.sendMessage()
        - Response: { message: string, citations: Array<{section_name: string, chunk_index: number}> }

     b. GET /api/v1/research/{id}/chat/history
        - Auth: Required (JWT)
        - RBAC: viewer+ role
        - Query params: ?page=1&limit=50
        - Call chatService.getChatHistory()
        - Response: PaginatedChatHistory

     c. DELETE /api/v1/research/{id}/chat/history
        - Auth: Required (JWT)
        - RBAC: viewer+ role
        - Call chatService.clearChatHistory()
        - Response: { success: true }

7. Create: backend/src/modules/pinecone/pinecone.module.ts and pinecone.service.ts
   - Service methods:
     - async upsert(vectors: Array<{id: string, values: number[], metadata: any}>)
     - async query(vector: number[], topK: number, filter?: any)
     - async delete(ids: string[])
     - async deleteByFilter(filter: any)
   - Use @pinecone/client npm package
   - Initialize with PINECONE_API_KEY, PINECONE_ENVIRONMENT

=== PART 3: Monitoring Service ===

8. Create: backend/src/modules/monitoring/monitoring.module.ts
   - Import: PrismaModule, BullMQ queues (monitoring-scrape, notifications-email)
   - Export: MonitoringService, MonitoringController
   - Note: Queue names use hyphens (monitoring-scrape, notifications-email) - add to QUEUE_NAMES if not present

9. Create: backend/src/modules/monitoring/services/monitoring.service.ts
   - Dependencies: PrismaService, MonitoringQueue, NotificationsQueue
   - Methods:
     a. async enableMonitoring(researchProjectId: string, userId: string, config: MonitoringConfigDto): Promise<MonitoringConfig>
        - Validate: user is owner/editor, tier is Premium+ (enforce tier check)
        - Create/update monitoring_configs row:
          - research_project_id
          - enabled: true
          - config: JSON (competitors, keywords, regulatory_jurisdictions, alert_thresholds, frequency)
        - Schedule initial monitoring:scrape job
        - Return monitoring config

     b. async updatePreferences(researchProjectId: string, userId: string, config: Partial<MonitoringConfigDto>): Promise<MonitoringConfig>
        - Validate: user is owner/editor
        - Update monitoring_configs.config JSON field
        - Return updated config

     c. async disableMonitoring(researchProjectId: string, userId: string): Promise<void>
        - Validate: user is owner/editor
        - Update monitoring_configs.enabled = false
        - Cancel scheduled monitoring:scrape jobs for this project

     d. async getAlerts(researchProjectId: string, userId: string, page: number = 1, limit: number = 20, filters?: {severity?: string, isRead?: boolean}): Promise<PaginatedAlerts>
        - Query monitoring_alerts where research_project_id
        - Apply filters (severity, isRead)
        - Order by created_at DESC
        - Paginate
        - Return: { data: MonitoringAlert[], pagination: {...} }

     e. async markAlertAsRead(researchProjectId: string, alertId: string, userId: string): Promise<void>
        - Update monitoring_alerts.is_read = true where id = alertId and research_project_id matches
        - Return success

10. Create: backend/src/modules/monitoring/controllers/monitoring.controller.ts
    - Endpoints:
      a. POST /api/v1/research/{id}/monitoring/enable
         - Auth: Required (JWT)
         - RBAC: owner/editor, Tier: Premium+
         - Request body: MonitoringConfigDto { competitors: string[], keywords: string[], regulatory_jurisdictions: string[], alert_thresholds: {...}, frequency: string }
         - Call monitoringService.enableMonitoring()
         - Response: MonitoringConfig

      b. PUT /api/v1/research/{id}/monitoring/preferences
         - Auth: Required (JWT)
         - RBAC: owner/editor
         - Request body: Partial<MonitoringConfigDto>
         - Call monitoringService.updatePreferences()
         - Response: MonitoringConfig

      c. DELETE /api/v1/research/{id}/monitoring/disable
         - Auth: Required (JWT)
         - RBAC: owner/editor
         - Call monitoringService.disableMonitoring()
         - Response: { success: true }

      d. GET /api/v1/research/{id}/monitoring/alerts
         - Auth: Required (JWT)
         - RBAC: viewer+ role
         - Query params: ?page=1&limit=20&severity=high&isRead=false
         - Call monitoringService.getAlerts()
         - Response: PaginatedAlerts

      e. PUT /api/v1/research/{id}/monitoring/alerts/{alertId}/read
         - Auth: Required (JWT)
         - RBAC: viewer+ role
         - Call monitoringService.markAlertAsRead()
         - Response: { success: true }

=== PART 4: Monitoring Worker (Web Scraping) ===

11. Update: workers/monitoring-worker/src/index.ts
    - Replace skeleton with full implementation
    - Consume from `monitoring-scrape` queue (hyphen, not colon - add to QUEUE_NAMES if needed)
    - Job data structure:
      {
        "researchProjectId": "uuid",
        "monitoringConfig": { competitors: string[], keywords: string[], regulatory_jurisdictions: string[], alert_thresholds: {...}, frequency: string }
      }

12. Create: workers/monitoring-worker/src/processors/monitoring.processor.ts
    - Function: processMonitoringScrape(job: Job)
    - Steps:
      a. Extract job data (researchProjectId, monitoringConfig)
      b. For each competitor URL in config.competitors:
         - Scrape website using Playwright (for dynamic) or Cheerio (for static)
         - Detect changes: compare with previous scrape (store last content hash in monitoring_configs)
         - If significant change detected:
            - Generate alert: { type: 'competitor_update', title: "...", severity: 'medium' }
            - Save to monitoring_alerts table
      c. For each keyword in config.keywords:
         - Search news APIs (NewsAPI, Google News RSS) or scrape news sites
         - Filter by relevance and date (last 24 hours)
         - If relevant news found:
            - Generate alert: { type: 'news', title: "...", severity: 'low' }
            - Save to monitoring_alerts table
      d. For each regulatory jurisdiction:
         - Scrape government regulatory sites or use APIs
         - Check for new regulations/updates
         - If regulatory change detected:
            - Generate alert: { type: 'regulatory', title: "...", severity: 'high' }
            - Save to monitoring_alerts table
      e. For each alert generated:
         - Check alert_thresholds from config (if severity >= threshold, send email)
         - If critical/high severity: enqueue to notifications-email queue (use QUEUE_NAMES.NOTIFICATIONS_EMAIL)
      f. Update monitoring_configs.last_scrape_at timestamp
      g. Schedule next scrape job based on frequency (daily, weekly, etc.)
      h. Return: { alertsGenerated: number, emailsQueued: number }

13. Create: workers/monitoring-worker/src/services/scraper.service.ts
    - Methods:
      - async scrapeWithPlaywright(url: string): Promise<string>
      - async scrapeWithCheerio(url: string): Promise<string>
      - async detectChanges(currentContent: string, previousHash: string): Promise<boolean>
      - async searchNews(keywords: string[]): Promise<NewsArticle[]>
      - async checkRegulatoryUpdates(jurisdiction: string): Promise<RegulatoryUpdate[]>

=== PART 5: Weekly Digest Worker ===

14. Create: workers/digest-worker/src/index.ts
    - Use BullMQ Worker Template
    - Consume from `digests-weekly` queue (hyphen, not colon - add to QUEUE_NAMES if needed)
    - Job data: { userId: string } (optional, if null process all users)

15. Create: workers/digest-worker/src/processors/digest.processor.ts
    - Function: processWeeklyDigest(job: Job)
    - Steps:
      a. Extract job data (userId - optional)
      b. Query monitoring_alerts from past 7 days:
         - Group by research_project_id and user_id
         - Filter: isRead = false OR severity IN ('high', 'critical')
      c. For each user with alerts:
         - Aggregate alerts by research project
         - Generate digest email content:
            - Subject: "Weekly Research Monitoring Digest - [Date Range]"
            - Body: List of research projects with unread/critical alerts
            - Include alert summaries (title, severity, source URL)
         - Enqueue to notifications-email queue (use QUEUE_NAMES.NOTIFICATIONS_EMAIL):
            - to: user.email
            - subject: digest subject
            - body: digest HTML/text
            - type: 'weekly_digest'
      d. Return: { usersProcessed: number, emailsQueued: number }

16. Schedule weekly digest job:
    - In backend startup or cron scheduler:
      - Use BullMQ Queue.add() with repeat pattern: '0 9 * * 1' (every Monday at 9 AM)
      - Queue: digests-weekly (hyphen, not colon)
      - Job data: { userId: null } (process all users)

=== PART 6: Integration Points ===

17. Trigger embedding generation after report completion:
    - In research-worker after PDF generation completes (or after ReportVersion is created):
      - Find or create ReportVersion record in database (get reportVersionId UUID)
      - Enqueue job to embeddings-generate queue (use QUEUE_NAMES.EMBEDDINGS_GENERATE):
        {
          researchProjectId: project.id,
          reportVersionId: reportVersion.id,  // UUID, not version number
          content: fullMarkdownContent,
          sections: extractedSections
        }

18. Trigger monitoring scrape jobs:
    - When monitoring enabled: schedule initial scrape job to monitoring-scrape queue
    - After each scrape: schedule next job based on frequency (daily, weekly, etc.)
    - Use BullMQ repeat patterns or manual scheduling with Queue.add()
    - Store last_scrape_at in monitoring_configs.config JSON field (not a separate column)

Verification Checklist:
- [ ] Embeddings worker processes jobs and stores vectors in Pinecone
- [ ] Chat endpoint retrieves relevant context using RAG
- [ ] Chat responses include source citations
- [ ] Chat history persists and retrieves correctly
- [ ] Tier limits enforced on chat messages
- [ ] Monitoring config saves preferences correctly
- [ ] Monitoring worker scrapes websites and detects changes
- [ ] Alerts generate when thresholds hit
- [ ] Email notifications queue for critical alerts
- [ ] Weekly digest worker aggregates and sends digests
- [ ] All endpoints enforce RBAC correctly
- [ ] Premium+ tier enforcement on monitoring features

Error Handling:
- Embedding generation failures: retry 3 times with exponential backoff
- Pinecone connection errors: log and retry, don't fail silently
- Scraping failures: log error, continue with other sources, don't fail entire job
- Chat without embeddings: return clear error message
- Monitoring config validation: return 400 with specific validation errors

Performance Targets:
- Embedding generation: < 2 minutes per report
- Chat response time: p95 < 500ms (including RAG retrieval)
- Monitoring scrape: < 5 minutes per research project
- Weekly digest: < 10 minutes for all users

Critical Implementation Notes:
1. **Queue Names**: All queue names use hyphens (not colons). Add missing queues to backend/src/common/queues/queue-names.ts:
   - MONITORING_SCRAPE: 'monitoring-scrape'
   - DIGESTS_WEEKLY: 'digests-weekly'
   (embeddings-generate and notifications-email already exist)

2. **MrpChunk Schema**: Use reportVersionId (UUID reference to ReportVersion), not reportVersion (number). Store pineconeVectorId field. Schema doesn't have token_count field - omit it.

3. **ChatMessage Schema**: Citations are embedded in content text as [Section: X] format, not stored as separate JSON field (schema doesn't have citations column).

4. **ReportVersion**: Must create/find ReportVersion record first before generating embeddings. Use reportVersionId UUID in job data and Pinecone vector IDs.

5. **Monitoring Config**: Store last_scrape_at timestamp in monitoring_configs.config JSON field (not a separate column).

6. **Worker Dependencies**: Workers need PrismaClient instance and Redis connection (use createConnection from @workers/shared/redis).
```

---

#### 3.8: Retention Cleanup System

**Add:**
- Retention cleanup worker
- Scheduled cleanup jobs
- Per-user deletion support

**Use:** BullMQ Worker Template + `system_build_guide.md` Section 7.3.4, 8.3.2

**Key Implementation Details:**
- `retention-cleanup` queue supports two modes:
  - Mode 1: Per-user deletion (triggered by `DELETE /users/me`)
  - Mode 2: Batch cleanup (daily cron, one job per tier)
- Delete expired projects and associated data (DB rows, S3 artifacts, Pinecone vectors)
- Retention periods enforced per tier

**New Job Queue:**
- `retention-cleanup` - Data retention enforcement (matches QUEUE_NAMES.RETENTION_CLEANUP)

**AI Prompt for Retention Cleanup System:**
```
I'm implementing the Retention Cleanup System for ResearchX, including the retention cleanup worker, per-user deletion (soft and hard), and scheduled batch cleanup by tier.

Reference:
- docs/system_build_guide.md Section 7.3.4 (Job Payloads - retention-cleanup), Section 8.3.2 (Data Retention Policy), Section 3.2.1 / 7.1.1 (Account Deletion DELETE /users/me)
- docs/Implementation_Architecture.md Step 19 (Retention Cleanup System, lines 1230-1285)
- backend/prisma/schema.prisma (User, ResearchProject, and all related models with onDelete behavior)
- backend/src/common/queues/retention.queue.ts (queue already exists)
- backend/src/common/queues/queue-names.ts (QUEUE_NAMES.RETENTION_CLEANUP = 'retention-cleanup')

Goal:
Implement data retention enforcement per tier and per-user account deletion. The worker consumes from the retention-cleanup queue in two modes: (1) per-user deletion when a user deletes their account, and (2) batch cleanup of expired research projects run daily per tier.

Assumptions:
- Backend: NestJS + TypeScript, Prisma for DB, BullMQ for queues
- S3 client configured for artifact deletion (AWS SDK or similar); env e.g. AWS_REGION, S3_BUCKET or BUCKET_NAME
- Pinecone client configured for vector deletion by metadata filter (same metadata keys as embeddings worker: research_project_id)
- Queue name uses hyphen: retention-cleanup (QUEUE_NAMES.RETENTION_CLEANUP)
- User model has status and deletedAt; research_projects have ownerId and createdAt
- Tier is determined by the project owner's Subscription: use Subscription where userId = ownerId and status = 'active'; take tier from that row (or 'free' if no active subscription)
- DELETE /users/me exists or will trigger enqueue of retention-cleanup job with mode: "user"
- Worker runs in Node with DATABASE_URL in env; load dotenv from repo root (e.g. config({ path: resolve(__dirname, '../../.env') })) before using Prisma

Components to Build:

=== PART 1: Retention Cleanup Worker ===

1. Create: workers/retention-worker/ (package.json, tsconfig.json mirror workers/research-worker or workers/digest-worker; depend on bullmq, @prisma/client, @workers/shared, dotenv, and S3/Pinecone SDKs as needed)
   - Create workers/retention-worker/src/index.ts
   - Load dotenv from repo root: config({ path: resolve(__dirname, '../../.env') })
   - Use createConnection() from @workers/shared/redis
   - Create Worker consuming queue name `retention-cleanup` (must match QUEUE_NAMES.RETENTION_CLEANUP)
   - Worker options: concurrency 1, attempts 1 (idempotent; failed jobs can retry next day)
   - Handler: call processRetentionCleanup(job) from retention.processor
   - Route job to processor based on job.data.mode

2. Create: workers/retention-worker/src/processors/retention.processor.ts
   - Function: processRetentionCleanup(job: Job): Promise<RetentionResult>
   - Parse job.data and validate: mode must be 'user' or 'batch'; if invalid, throw new Error('Invalid retention job mode')
   - Mode 'user': require user_id and hard_delete (boolean); call processUserDeletion(job)
   - Mode 'batch': require tier (free|basic|premium), optional batch_size (default 100), optional dry_run (default false); call processBatchCleanup(job)
   - Return result object with counts (e.g. projectsDeleted, s3KeysDeleted, vectorsDeleted)
   - Use PrismaClient (new PrismaClient() after dotenv load); same pattern as workers/research-worker

=== PART 2: Mode 1 - Per-User Deletion ===

3. Implement processUserDeletion(job) in retention.processor.ts
   - Job data (Mode 1):
     {
       "job_id": "uuid",
       "mode": "user",
       "user_id": "uuid",
       "hard_delete": false
     }
   - If hard_delete === false (triggered by DELETE /users/me):
     a. Find user by user_id
     b. Set users.status = 'deleted', users.deletedAt = now()
     c. Anonymize PII: set email to e.g. "deleted_{user_id}@deleted.local", firstName/lastName to null or "Deleted User", passwordHash to null
     d. Revoke all refresh tokens for this user (delete or mark revoked)
     e. Do not delete research_projects or S3 yet; they will be removed on hard_delete
     f. Return { mode: 'user', soft_delete: true, user_id }
   - If hard_delete === true (scheduled 30 days after soft-delete):
     a. Find user by user_id; optionally enforce status = 'deleted' and deletedAt <= now - 30 days (to avoid accidental early hard-delete)
     b. Get all research_projects where ownerId = user_id
     c. For each project (order does not matter): call getS3KeysForProject(prisma, project.id); delete those S3 objects; call deletePineconeVectorsByProject(project.id); then prisma.researchProject.delete({ where: { id: project.id } }). Cascades will remove research_tasks, report_versions, attachments, mrp_chunks, chat_messages, comments, activity_log, monitoring_configs, monitoring_alerts, team_members, project_invites, benchmark_scores.
     d. Do not delete User before projects: deleting ResearchProject first ensures all project-scoped data (including chat_messages for that project) is removed. Then delete User (Prisma will cascade: subscriptions, refresh_tokens, notifications, oauth_accounts, team_members where this user is member, etc.). Use prisma.user.delete({ where: { id: user_id } }).
     e. Return { mode: 'user', hard_delete: true, user_id, projectsDeleted, s3KeysDeleted, vectorsDeleted }

=== PART 3: Mode 2 - Batch Cleanup by Tier ===

4. Implement processBatchCleanup(job) in retention.processor.ts
   - Job data (Mode 2):
     {
       "job_id": "uuid",
       "mode": "batch",
       "tier": "free",
       "batch_size": 100,
       "dry_run": false
     }
   - Retention periods (from system_build_guide.md 8.3.2):
     - free: 7 days
     - basic: 6 months (180 days)
     - premium: 2 years (730 days)
     - enterprise: skip (no automatic cleanup; do not enqueue batch job for this tier)
   - Steps:
     a. Retention days: free = 7, basic = 182 (6 months), premium = 730 (2 years). Compute cutoff = now() - retention_days.
     b. Find expired research projects for this tier:
        - Get project owner IDs that currently have this tier: query Subscription where tier = job.data.tier and status = 'active', select distinct userId. Also need projects whose owner has no active subscription (treat as 'free'): for tier === 'free', include owners with no active subscription or subscription.tier = 'free'.
        - Query ResearchProject where ownerId in (those user IDs) and createdAt < cutoff. Order by createdAt asc (oldest first). Limit batch_size.
     c. If dry_run === true: return { mode: 'batch', tier, dry_run: true, projectIds: [...], count: N } without deleting
     d. For each expired project (in a loop or transaction per project to allow partial progress on failure):
        - getS3KeysForProject(prisma, project.id) from Attachment (researchProjectId = project.id, field s3Key) and from ReportVersion (researchProjectId = project.id) -> mrpPdfAttachmentId -> Attachment.s3Key
        - deleteS3Keys(keys)
        - deletePineconeVectorsByProject(project.id) — use same metadata key as embeddings worker (e.g. research_project_id)
        - prisma.researchProject.delete({ where: { id: project.id } }) — cascades remove all related rows
     e. Return { mode: 'batch', tier, projectsDeleted, s3KeysDeleted, vectorsDeleted, batchProcessed }

=== PART 4: S3 and Pinecone Helpers ===

5. Create: workers/retention-worker/src/services/artifact-cleanup.service.ts (or inline in processor)
   - deleteS3Keys(keys: string[]): delete objects from S3 bucket; use env S3_BUCKET or BUCKET_NAME; skip empty keys; batch delete if API allows
   - getS3KeysForProject(prisma, researchProjectId): (1) prisma.attachment.findMany({ where: { researchProjectId }, select: { s3Key: true } }) (2) prisma.reportVersion.findMany({ where: { researchProjectId }, select: { mrpPdfAttachmentId: true } }) then for each non-null mrpPdfAttachmentId get Attachment.s3Key. Return deduplicated list of s3Key strings
   - deletePineconeVectorsByProject(projectId: string): delete by metadata filter matching how embeddings worker stores them (e.g. filter: { research_project_id: projectId }). If Pinecone API uses a different filter format (e.g. namespace + filter expression), implement accordingly. Alternative: list vectors by prefix mrp:{projectId}: and delete by ID

=== PART 5: Scheduling and Triggers ===

6. Schedule batch cleanup (backend or separate cron):
   - Daily cron: for each tier in ['free', 'basic', 'premium'] enqueue one job to retention-cleanup:
     - Queue: retention-cleanup (QUEUE_NAMES.RETENTION_CLEANUP)
     - Job data: { job_id: uuid(), mode: 'batch', tier: 'free' | 'basic' | 'premium', batch_size: 100, dry_run: false }
   - Use repeat pattern or external scheduler (e.g. 0 2 * * * for 2 AM daily)

7. Trigger per-user job (in DELETE /users/me handler):
   - On soft-delete: enqueue one job: { job_id: uuid(), mode: 'user', user_id: userId, hard_delete: false }
   - Schedule hard-delete for 30 days later: enqueue job with delay or use a scheduled job that runs daily and enqueues hard_delete for users where status = 'deleted' and deletedAt <= now - 30 days

Verification Checklist:
- [ ] Job payload validation: invalid or missing mode / user_id / tier returns clear error
- [ ] Per-user soft-delete sets status and deletedAt and anonymizes PII; refresh tokens revoked
- [ ] Per-user hard-delete runs after 30 days and removes all user data, projects, S3, Pinecone
- [ ] Batch cleanup processes only expired projects for the given tier (owner's current subscription tier or 'free')
- [ ] Tier retention periods: Free 7d, Basic 182d (6mo), Premium 730d (2y); Enterprise skipped
- [ ] S3 artifacts deleted correctly (no orphaned objects); keys from Attachment and ReportVersion->Attachment
- [ ] Pinecone vectors deleted correctly (by project); metadata filter matches embeddings worker
- [ ] Database cleanup is complete and no FK violations; deletion order: S3/Pinecone then project, then user last
- [ ] No orphaned records remain
- [ ] dry_run returns projectIds and count without deleting

Error Handling:
- Use attempts: 1 for retention-cleanup jobs (idempotent; next run will retry)
- Persist each cleanup outcome in `RetentionCleanupRun` using `job_id` plus subject as the idempotency key.
- S3/Pinecone errors must fail closed for that subject: preserve DB metadata, mark the cleanup failed/quarantined, and retry from durable ledger state instead of deleting database rows.

Critical Implementation Notes:
1. **Queue name**: Use `retention-cleanup` (hyphen), not retention:cleanup. Matches QUEUE_NAMES.RETENTION_CLEANUP.
2. **Tier for batch**: Expired projects are determined by the owner's current subscription: Subscription where status = 'active' and tier = job.data.tier; users with no active subscription count as 'free'. Run one batch job per tier (free, basic, premium) each day; skip enterprise.
3. **Deletion order**: For each project, always delete S3 and Pinecone first, then delete ResearchProject (cascade removes all related rows). For hard_delete user: delete all projects (with S3/Pinecone) first, then delete User so cascades do not leave orphaned FKs.
4. **User soft-delete**: Anonymize PII so 30-day recovery is possible without exposing data; hard_delete removes everything. Ensure anonymized email is unique (e.g. deleted_{userId}@deleted.local).
5. **Prisma in worker**: Instantiate PrismaClient once in processor or index after dotenv; use same DATABASE_URL as backend.
6. **Pinecone filter**: Use the same metadata key(s) as the embeddings worker when deleting (e.g. research_project_id). Vector IDs follow pattern mrp:{researchProjectId}:v{reportVersionId}:chunk:{index}.
```

---

#### 3.9: Frontend Polish (Week 10+)

**Add:**
- shadcn/ui components
- Better UX
- Charts and visualizations (Recharts for benchmark scores)
- Mobile responsiveness
- WebSocket client integration

**Use:** Frontend Page Template + `system_build_guide.md` Section 6.1.1, 7.2

---

## How to Use This Strategy

### For Each Component

1. **Check if template exists**
   - If yes: Copy template, fill in specifics
   - If no: Check if it's complex (needs detailed prompt) or simple (use existing template)

2. **Reference system_build_guide.md**
   - Find relevant section (API specs, DB schema, data flows)
   - Implement requirements

3. **Build incrementally**
   - Get it working first
   - Add tests
   - Refine later

4. **Test integration**
   - Verify it works with existing components
   - Fix integration issues immediately

### When to Use Detailed Prompts

**Use detailed prompts ONLY for:**
- LLM Adapter Service (complex fallback logic)
- Project Manager AI (complex orchestration)
- Expert AI Agent Framework (complex base class)
- Integration AI Service (complex synthesis with benchmark scores)
- Refinement Flow (delta updates, vector cleanup)
- Export Functionality (multi-format generation)
- PDF Generation Worker (complex Puppeteer setup)
- Billing & Subscriptions (provider abstraction, tier enforcement, webhook handling)
- Retention Cleanup Worker (multi-mode deletion logic)

**Use templates for everything else:**
- CRUD services
- REST controllers
- Simple workers
- Frontend pages
- Files/Uploads service
- Collaboration services
- Monitoring services

---

## Quality Gates

### Before Moving to Next Component

- [ ] Component works in isolation
- [ ] Integration test passes
- [ ] No critical bugs
- [ ] Code follows templates/patterns
- [ ] Basic error handling in place

### Before Moving to Next Phase

- [ ] All components in phase work together
- [ ] E2E test for phase passes
- [ ] Performance acceptable
- [ ] No blocking issues

---

## Common Patterns

### Adding a New Service

```bash
# 1. Copy template
cp templates/nestjs-service.template.ts src/modules/[module]/[service].service.ts

# 2. Replace placeholders
# [Component] → Actual name
# [methodName] → Actual methods

# 3. Reference system_build_guide.md
# Find API specs, DB schema, requirements

# 4. Implement business logic

# 5. Write tests
```

### Adding a New Controller

```bash
# 1. Copy template
cp templates/nestjs-controller.template.ts src/modules/[module]/[controller].controller.ts

# 2. Add routes from system_build_guide.md Section 7.1

# 3. Wire up service

# 4. Add RBAC guards

# 5. Test endpoints
```

### Adding a New Worker

```bash
# 1. Copy template
cp templates/bullmq-worker.template.ts workers/[worker]/[processor].processor.ts

# 2. Configure queue name

# 3. Implement job processing logic

# 4. Add error handling

# 5. Test with real jobs
```

---

## Troubleshooting

### Integration Issues

**Problem:** Components don't work together

**Solution:**
1. Check interface contracts match exactly
2. Verify database schema is correct
3. Check queue payloads match expected format
4. Review error logs
5. Add integration tests

### Template Doesn't Fit

**Problem:** Template doesn't match component needs

**Solution:**
1. Use template as starting point
2. Modify as needed
3. Update template if pattern is reusable
4. Document deviation

### Performance Issues

**Problem:** Component is too slow

**Solution:**
1. Profile to find bottleneck
2. Add database indexes
3. Add caching (Redis)
4. Optimize queries
5. Consider async processing

---

## Success Metrics

### Week 1 (Skeleton)
- [ ] End-to-end flow works
- [ ] Can demo: Register → Submit → Download PDF
- [ ] Architecture validated

### Week 2 (Templates)
- [ ] 5-7 templates created
- [ ] Templates tested with 2-3 components
- [ ] Templates documented

### Week 3+ (Features)
- [ ] Features added incrementally
- [ ] Each feature tested before next
- [ ] No major refactoring needed
- [ ] System remains stable
- [ ] All MVP endpoints implemented
- [ ] All job queues operational
- [ ] Vector cleanup works on version updates
- [ ] Retention policy enforced

---

## Key Principles

1. **Working code > Perfect documentation**
2. **Templates > Individual prompts** (for 80% of components)
3. **Incremental > Big bang**
4. **Test integration early**
5. **Fix architecture issues immediately**
6. **Learn from each component**

---

---

## Alignment with Implementation Architecture

This strategy document provides **high-level guidance** for AI-assisted development. For **detailed step-by-step instructions**, refer to `Implementation_Architecture.md`.

**Mapping:**
- **Phase 1 (Skeleton)** → `Implementation_Architecture.md` Phase 2 (Steps 7-11)
- **Phase 2 (Templates)** → `Implementation_Architecture.md` Phase 3 (Step 12)
- **Phase 3 (Features)** → `Implementation_Architecture.md` Phase 4 (Steps 13-19)
  - 3.1 (Real Auth) → Step 13
  - 3.2 (AI Orchestration) → Step 14
  - 3.3 (Files/Uploads) → Step 14.5
  - 3.4 (Remaining Agents) → Step 15
  - 3.5 (Collaboration) → Step 16
  - 3.6 (Billing) → Step 17
  - 3.7 (Chat & Monitoring) → Step 18
  - 3.8 (Retention Cleanup) → Step 19 (Retention Cleanup System)
  - 3.9 (Frontend Polish) → Step 19 (Frontend Polish - can be done in parallel)

**When to use which document:**
- **AI_BUILD_STRATEGY.md**: High-level approach, AI prompt templates, when to use templates vs detailed prompts
- **Implementation_Architecture.md**: Detailed step-by-step instructions, verification checklists, exact API endpoints, job queues, dependencies

---

**Remember:** The best code is code that works. Build incrementally, test continuously, iterate based on learnings.

