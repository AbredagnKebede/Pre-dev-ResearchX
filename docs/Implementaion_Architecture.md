# ResearchX Implementation Roadmap

_This document is the project management guide for building the ResearchX system, from initial concept to production deployment. It is designed for AI-assisted solo development using tools like Cursor._

---

## Quick Reference

### Project Status Dashboard

| Phase                                 | Status      | Progress  |
| ------------------------------------- | ----------- | --------- |
| Phase 0: Planning & Documentation     | Completed   | 5/5 steps |
| Phase 1: Development Environment      | Completed   | 1/1 steps |
| Phase 2: Working Skeleton             | In Progress | 4/5 steps |
| Phase 3: Create Templates             | Not Started | 0/1 steps |
| Phase 4: Incremental Feature Building | Not Started | 0/9 steps |
| Phase 5: Integration & Testing        | Not Started | 0/3 steps |
| Phase 6: Deployment                   | Not Started | 0/2 steps |

**Current Phase:** Phase 2 - Working Skeleton  
**Next Action:** Step 10 - Basic Frontend (In Progress)

**Strategy:** Follow `docs/AI_BUILD_STRATEGY.md` for incremental skeleton-first development approach.

### Technology Stack Summary

| Layer          | Technology                                                               |
| -------------- | ------------------------------------------------------------------------ |
| Frontend       | React 18, TypeScript, Vite, Tailwind, shadcn/ui, Zustand, TanStack Query |
| Backend        | Node.js 20 LTS, NestJS, Prisma, Passport.js                              |
| Database       | PostgreSQL 15, Redis + BullMQ                                            |
| Vector DB      | Pinecone                                                                 |
| LLM Providers  | OpenAI (primary), Anthropic (fallback), Google Gemini (fallback-2)       |
| Storage        | AWS S3                                                                   |
| Payments       | Stripe                                                                   |
| Real-time      | Socket.io                                                                |
| PDF Generation | Puppeteer                                                                |

### Key Project Directories

```
researchx/
├── docs/                    # Documentation (PRD, PDR, guides)
├── frontend/                # React SPA
├── backend/                 # NestJS API
├── workers/                 # BullMQ workers
├── infrastructure/          # Terraform, Docker
└── tests/                   # E2E and system tests
```

### Key Documentation Files

| File                         | Purpose                              |
| ---------------------------- | ------------------------------------ |
| `Idea.md`                    | Original vision and concept          |
| `ResearchX_PRD.md`           | Product requirements                 |
| `ResearchX_PDR.md`           | Technical design                     |
| `system_build_guide.md`      | **Primary implementation reference** |
| `Layers_Guide/`              | Layer-specific documentation         |
| `components_of_researchx.md` | Component breakdown                  |
| `Component_Builder_Prompts/` | AI-ready implementation prompts      |

---

## Phase 0: Planning & Documentation (COMPLETED)

_All planning steps are complete. These steps established the foundation documents._

---

### Step 1. Capture the idea in `Idea.md`

**Priority:** P0 (Critical Path) | **Effort:** S | **Dependencies:** None

- High-level vision from stakeholders; no technical details.

**Output:**

- `Idea.md`

**Status:**

- [ ] To-Do
- [ ] In Progress
- [x] Done

**Second Remediation Notes (2026-05-16):**

- Collaboration side-effect outbox dispatch now claims both BullMQ queue events and collaboration side-effect events.
- Notification side effects are idempotent across DB success followed by Redis publish retry.
- Invite create/accept flows now write practical domain mutations, activity, email/realtime outbox records, and member-joined side effects transactionally.
- Invite login redirects, frontend role-based action visibility, and degraded-report downloads were hardened.
- Backend verification is green: workspace typechecks, backend tests, backend coverage, full workspace tests, and changed-file lint diagnostics.
- Latest collaboration coverage evidence: services above 80% statements/lines/functions, controllers near 90% statements/lines, WebSocket guard and Redis Pub/Sub above 80% statements/lines.

---

### Step 2. Create `ResearchX_PRD.md` and `ResearchX_PDR.md` from the idea

**Priority:** P0 (Critical Path) | **Effort:** M | **Dependencies:** Step 1

- Translate the idea into requirements (PRD) and a high-level design/architecture (PDR).

**Input:**

- `Idea.md`

**Output:**

- `ResearchX_PRD.md`
- `ResearchX_PDR.md`

<details>
<summary>How to automate this step with an LLM</summary>

- System prompt:

```text
You are a senior Product Manager and Software Architect. From the provided Idea.md, generate:
1) ResearchX_PRD.md (requirements)
2) ResearchX_PDR.md (architecture)
PRD must include: problem statement, goals/non-goals, personas, scope, functional and non-functional requirements, success metrics, assumptions, risks.
PDR must include: architecture overview, context and component diagrams (described in text), key components, data flows, data storage choices, assumptions, risks, open questions.
Output two clearly separated Markdown sections titled "ResearchX_PRD.md" and "ResearchX_PDR.md".
```

- User prompt template:

```text
Input Idea.md:
<paste contents of `Idea.md` here>
```

- Deliverables:
  - Clean PRD and PDR Markdown ready to save as `ResearchX_PRD.md` and `ResearchX_PDR.md`
- Review checklist:
  - Traceability from idea → requirements
  - No contradictions; acceptance criteria testable
  - Risks and open questions explicitly listed
- Save:
  - Save outputs to `ResearchX_PRD.md` and `ResearchX_PDR.md`

</details>

**Status:**

- [ ] To-Do
- [ ] In Progress
- [x] Done

**Second Remediation Notes (2026-05-16):**

- Collaboration side-effect outbox dispatch now claims both BullMQ queue events and collaboration side-effect events.
- Notification side effects are idempotent across DB success followed by Redis publish retry.
- Invite create/accept flows now write practical domain mutations, activity, email/realtime outbox records, and member-joined side effects transactionally.
- Invite login redirects, frontend role-based action visibility, and degraded-report downloads were hardened.
- Backend verification is green: workspace typechecks, backend tests, backend coverage, full workspace tests, and changed-file lint diagnostics.
- Latest collaboration coverage evidence: services above 80% statements/lines/functions, controllers near 90% statements/lines, WebSocket guard and Redis Pub/Sub above 80% statements/lines.

---

### Step 3. Produce `system_build_guide.md` as the development blueprint

**Priority:** P0 (Critical Path) | **Effort:** L | **Dependencies:** Step 2

- Define layers, responsibilities, technology choices, and how layers interact.
- After producing this file, verify if the file is clear, concise, and without any contradictions or anything that blocks from moving to the next step of the system.

**Inputs:**

- `ResearchX_PRD.md`
- `ResearchX_PDR.md`

**Output:**

- `system_build_guide.md`

**Build Guide Reference:** This file IS the build guide (Sections 0-14)

<details>
<summary>How to automate this step with an LLM</summary>

- System prompt:

```text
You are a Solution Architect. Using the PRD and PDR, produce `system_build_guide.md`:
- Define layers, responsibilities, interfaces, data contracts, and technology choices
- Describe interactions and sequencing among layers
- Map choices back to PRD requirements and NFRs
- End with a self-review: list contradictions, ambiguities, and blockers; propose fixes
Return Markdown suitable for `system_build_guide.md`.
```

- User prompt template:

```text
Input PRD:
<paste contents of `ResearchX_PRD.md` here>

Input PDR:
<paste contents of `ResearchX_PDR.md` here>
```

- Deliverables:
  - `system_build_guide.md` draft + list of issues/resolutions
- Review checklist:
  - Clear layer boundaries and interfaces
  - Tech choices justified and tied to requirements
  - No contradictions; blockers resolved or tracked
- Save:
  - Save to `system_build_guide.md` (update iteratively after fixes)

</details>

**Status:**

- [ ] To-Do
- [ ] In Progress
- [x] Done

---

### Step 4. Create `Layers_Guide/` with a guide for each system layer

**Priority:** P0 (Critical Path) | **Effort:** M | **Dependencies:** Step 3

- Document each layer's purpose, boundaries, interfaces, and tech stack.

**Input:**

- `system_build_guide.md`

**Output:**

- `Layers_Guide/*_Guide.md` files (7 files total)

**Build Guide Reference:** Section 2.2 (Logical Layer Design)

<details>
<summary>How to automate this step with an LLM</summary>

- System prompt:

```text
You are documenting a multi-layer architecture. From `system_build_guide.md`, create one Markdown file per layer:
`Layers_Guide/<LayerName>_Layer_Guide.md` containing: purpose, responsibilities, inbound/outbound interfaces, data models/schemas, tech stack, constraints, failure modes, observability, and test strategy.
Return the set of file contents separated by headings with their target filenames.
```

- User prompt template:

```text
Input system_build_guide.md:
<paste contents of `system_build_guide.md` here>
```

- Minimal file template:

```text
# <LayerName> Layer Guide
Purpose
Responsibilities
Interfaces (Inbound/Outbound)
Data Models and Schemas
Tech Stack
Operational Concerns (scaling, resilience, security)
Observability (logs/metrics/traces)
Test Strategy
Open Questions and Risks
```

- Deliverables:
  - One guide per layer under `Layers_Guide/`
- Review checklist:
  - Interfaces align across layers
  - No overlap/conflicting responsibilities
  - Terminology consistent with the build guide
- Save:
  - Save each file to `Layers_Guide/<LayerName>_Layer_Guide.md`

</details>

**Verification Checklist:**

- [x] All 7 layers documented
- [x] Interfaces align across adjacent layers
- [x] No conflicting responsibilities between layers

**Status:**

- [ ] To-Do
- [ ] In Progress
- [x] Done

---

### Step 5. Review `system_build_guide.md` for clarity, consistency, and blockers

**Priority:** P0 (Critical Path) | **Effort:** S | **Dependencies:** Steps 3, 4

- Resolve contradictions and ensure nothing blocks the next steps.

**Input:**

- `system_build_guide.md`

**Output:**

- Review notes and decisions (see `review.md`)

**Build Guide Reference:** All sections (comprehensive review)

<details>
<summary>How to automate this step with an LLM</summary>

- System prompt:

```text
You are an Architecture Reviewer. Critique `system_build_guide.md`: identify contradictions, ambiguities, missing decisions, and risky assumptions. Propose concrete fixes and revised sections. Provide a prioritized list of blockers and suggested resolutions.
```

- User prompt template:

```text
Input system_build_guide.md:
<paste contents of `system_build_guide.md` here>
```

- Deliverables:
  - Defect list with severity and proposed fixes
  - Optional revised excerpts ready to merge
- Review checklist:
  - All blockers have a clear resolution owner/next step
  - No contradictions with PRD/PDR
- Save:
  - Apply accepted edits to `system_build_guide.md`

</details>

**Status:**

- [ ] To-Do
- [ ] In Progress
- [x] Done

---

## Phase 1: Development Environment Setup

_Set up the foundational development environment before implementing any components._

---

### Step 6. Initialize project structure and local development infrastructure

**Priority:** P0 (Critical Path) | **Effort:** M | **Dependencies:** Steps 1-5

- Set up the monorepo project structure as defined in the build guide.
- Configure Docker Compose for local services (PostgreSQL, Redis).
- Initialize all package configurations and tooling.

**Inputs:**

- `system_build_guide.md` (Section 11.1)

**Outputs:**

- Working development environment
- `docker-compose.yml` for local services
- Project scaffolding with all packages initialized
- Basic CI workflow (lint, typecheck)

**Build Guide Reference:** Section 11.1 (Development Environment Setup), Section 11.1.2 (Code Organization)

<details>
<summary>How to automate this step with an LLM</summary>

- System prompt:

```text
You are a DevOps Engineer setting up a TypeScript monorepo for a full-stack application.
Create:
1) Project structure following the layout in system_build_guide.md Section 11.1.2
2) docker-compose.yml with PostgreSQL 15 and Redis containers
3) Root package.json with workspaces (frontend, backend, workers)
4) TypeScript configs (tsconfig.json) for strict mode
5) ESLint + Prettier configuration
6) Basic GitHub Actions workflow for lint and typecheck
7) Environment variable templates (.env.example)
8) README with setup instructions

Use Node.js 20 LTS, pnpm or npm workspaces. Follow best practices for monorepo structure.
```

- User prompt template:

```text
Project name: researchx
Tech stack from system_build_guide.md Section 6.1:
- Frontend: React 18, Vite, TypeScript, Tailwind, shadcn/ui
- Backend: NestJS, Prisma, TypeScript
- Database: PostgreSQL 15, Redis
- Queue: BullMQ
```

- Deliverables:
  - Complete project scaffolding
  - Docker configuration
  - CI workflow
  - Setup documentation

</details>

**Verification Checklist:**

- [x] `docker-compose up` starts PostgreSQL and Redis successfully
- [x] `npm install` (or `pnpm install`) completes without errors
- [x] `npm run lint` passes
- [x] `npm run typecheck` passes
- [x] `.env.example` contains all required environment variables
- [x] README explains how to start the development environment

**Status:**

- [ ] To-Do
- [ ] In Progress
- [x] Done

---

## Phase 2: Working Skeleton (Week 1)

_Build a minimal end-to-end flow to validate architecture before building all features._

**Strategy Reference:** `docs/AI_BUILD_STRATEGY.md` Phase 1

---

### Step 7. Database Schema & Foundation

**Priority:** P0 (Critical Path) | **Effort:** M | **Dependencies:** Step 6

- Set up complete database schema with Prisma
- Create health/ready endpoints
- Initialize shared types and utilities

**Inputs:**

- `system_build_guide.md` Section 8.1.1 (Database Schema)
- `AI_BUILD_STRATEGY.md` Step 1.1

**Outputs:**

- Complete Prisma schema (all tables)
- Initial migration
- Seed script with test data
- Health endpoints (`GET /api/v1/health`, `GET /api/v1/ready`)

**Build Guide Reference:** Section 8.1.1 (Database Schema), Section 7.1.9 (Ops Endpoints)

**AI Prompt:** See `AI_BUILD_STRATEGY.md` Step 1.1

**Verification Checklist:**

- [x] `npx prisma migrate dev` runs successfully
- [x] All tables created with indexes
- [x] Health endpoint returns 200
- [x] Ready endpoint checks database connection
- [x] Seed script creates test data

**Status:**

- [ ] To-Do
- [ ] In Progress
- [x] Done

---

### Step 8. Minimal Auth Flow

**Priority:** P0 (Critical Path) | **Effort:** M | **Dependencies:** Step 7

- Implement basic authentication (register, login, JWT, refresh token)
- Skip OAuth, MFA, password reset for now (add later)

**Inputs:**

- `system_build_guide.md` Section 3.2.1, 7.1.1
- `AI_BUILD_STRATEGY.md` Step 1.2

**Outputs:**

- `POST /api/v1/auth/register`
- `POST /api/v1/auth/login`
- `POST /api/v1/auth/refresh`
- `GET /api/v1/auth/me` (protected)
- JWT guard middleware

**Build Guide Reference:** Section 3.2.1 (Authentication Service), Section 7.1.1 (Auth Endpoints)

**AI Prompt:** See `AI_BUILD_STRATEGY.md` Step 1.2

**Verification Checklist:**

- [x] User can register with email/password
- [x] User can login and receive JWT
- [x] Protected route requires valid JWT
- [x] Refresh token stored in httpOnly cookie
- [x] Basic refresh token rotation works

**Status:**

- [ ] To-Do
- [ ] In Progress
- [x] Done

---

### Step 9. One Research Project End-to-End (Mock AI)

**Priority:** P0 (Critical Path) | **Effort:** L | **Dependencies:** Step 8

- Build complete research flow with **mock AI** (hardcoded responses)
- Prove architecture works before adding real LLM calls

**Inputs:**

- `system_build_guide.md` Section 5.1 (Research Generation Flow)
- `AI_BUILD_STRATEGY.md` Step 1.3

**Outputs:**

- `POST /api/v1/research/submit`
- BullMQ queues: `research:submissions`, `research:tasks`, `research:synthesis`, `pdf:generation`
- Mock Project Manager AI (hardcoded task list)
- Mock Expert AI Agent (hardcoded JSON + markdown)
- Mock Integration AI (combines outputs)
- PDF generation worker
- `GET /api/v1/research/{id}/download`

**Build Guide Reference:** Section 5.1 (Research Generation Flow), Section 7.1.2 (Research Endpoints)

**AI Prompt:** See `AI_BUILD_STRATEGY.md` Step 1.3

**Verification Checklist:**

- [x] User can submit research project
- [x] Job enqueued and processed
- [x] Mock agents return structured output
- [x] PDF generates successfully
- [x] User can download PDF
- [x] Full flow works end-to-end

**Status:**

- [ ] To-Do
- [ ] In Progress
- [x] Done

---

### Step 10. Basic Frontend

**Priority:** P0 (Critical Path) | **Effort:** M | **Dependencies:** Step 9

- Build minimal frontend to interact with skeleton
- No fancy UI, just functional

**Inputs:**

- `system_build_guide.md` Section 6.1.1 (Frontend Tech)
- `AI_BUILD_STRATEGY.md` Step 1.4

**Outputs:**

- Login page
- Dashboard (list research projects)
- Project detail page (view PDF)

**Build Guide Reference:** Section 6.1.1 (Frontend Tech)

**AI Prompt:** See `AI_BUILD_STRATEGY.md` Step 1.4

**Verification Checklist:**

- [x] User can login
- [x] Dashboard shows research projects
- [x] User can view project details
- [x] User can download PDF
- [x] Basic error handling works

**Status:**

- [ ] To-Do
- [ ] In Progress
- [x] Done

---

### Step 11. Integration Test

**Priority:** P0 (Critical Path) | **Effort:** S | **Dependencies:** Step 10

- E2E test: Register → Login → Submit Research → Download PDF
- Verify full skeleton works

**Inputs:**

- Completed skeleton (Steps 7-10)

**Outputs:**

- E2E test suite
- Test results

**Verification Checklist:**

- [x] E2E test passes
- [x] All integration points work
- [x] No critical bugs
- [x] Architecture validated

**Status:**

- [ ] To-Do
- [ ] In Progress
- [x] Done

---

## Phase 3: Create Reusable Templates (Week 2)

_Build templates for 80% of components instead of individual prompts._

**Strategy Reference:** `docs/AI_BUILD_STRATEGY.md` Phase 2

---

### Step 12. Create Reusable Templates

**Priority:** P0 (Critical Path) | **Effort:** M | **Dependencies:** Step 11 (Skeleton Complete)

- Create 5-7 reusable templates for common patterns
- Test templates with 2-3 components
- Document template usage

**Inputs:**

- `AI_BUILD_STRATEGY.md` Phase 2
- `PRACTICAL_APPROACH.md` (template examples)
- Completed skeleton (validates patterns)

**Outputs:**

- `templates/nestjs-service.template.ts`
- `templates/nestjs-controller.template.ts`
- `templates/bullmq-worker.template.ts`
- `templates/expert-ai-agent.template.ts`
- `templates/frontend-page.template.tsx`
- `templates/integration-test.template.ts`
- Template documentation

**Build Guide Reference:** Section 6.3 (Code Organization Principles)

**What to Create:**

1. **NestJS Service Template**
   - Standard service structure
   - Prisma injection
   - Error handling pattern
   - Logging
   - TypeScript interfaces

2. **NestJS Controller Template**
   - Standard REST endpoints
   - DTO validation
   - RBAC guards
   - Error responses
   - Pagination support

3. **BullMQ Worker Template**
   - Queue processor setup
   - Job payload typing
   - Error handling with retries
   - Progress updates
   - Status tracking

4. **Expert AI Agent Template**
   - Base class structure
   - Prompt generation pattern
   - Response parsing
   - Error handling
   - Result storage

5. **Frontend Page Template**
   - React component structure
   - TanStack Query setup
   - Error handling
   - Loading states
   - Form handling

6. **Integration Test Template**
   - Test setup (Supertest)
   - Database seeding
   - Mock external services
   - Cleanup after tests

**AI Prompt:**

```
I'm creating reusable templates for ResearchX development.

Reference: docs/PRACTICAL_APPROACH.md Templates 1-6

Create templates in templates/ directory:
1. NestJS Service Template - standard service structure with Prisma, error handling, logging
2. NestJS Controller Template - REST endpoints with DTOs, RBAC, pagination
3. BullMQ Worker Template - queue processor with retry logic, progress updates
4. Expert AI Agent Template - base class for AI agents with prompt/response handling
5. Frontend Page Template - React component with TanStack Query, error handling
6. Integration Test Template - test setup with database seeding, mocks

Each template should:
- Include placeholders for customization
- Follow patterns from skeleton code
- Include comments explaining usage
- Be copy-paste ready

Make templates practical and immediately usable.
```

**Verification Checklist:**

- [ ] All 6 templates created
- [ ] Templates tested with 2-3 components
- [ ] Templates documented with usage examples
- [ ] Templates follow patterns from skeleton
- [ ] Placeholders clearly marked

**Status:**

- [ ] To-Do
- [ ] In Progress
- [ ] Done
- [x] Unnecessary

---

## Phase 4: Incremental Feature Building (Week 3+)

_Build features one at a time, test, integrate, move on. Use templates for 80% of components._

**Strategy Reference:** `docs/AI_BUILD_STRATEGY.md` Phase 3

---

### Step 13. Real Authentication (Week 3)

**Priority:** P0 (Critical Path) | **Effort:** M | **Dependencies:** Step 12(but not mandatory)

- Add OAuth, password reset, email verification to skeleton
- Complete refresh token family tracking
- Add RBAC middleware
- Implement password change and account deletion

**Inputs:**

- `system_build_guide.md` Section 3.2.1, 7.1.1, 9.1.1, 9.1.3
- `AI_BUILD_STRATEGY.md` Step 3.1
- Templates from Step 12

**Outputs:**

- OAuth integration (Google, GitHub)
- Password reset flow
- Email verification
- Password change endpoint
- Account deletion with retention cleanup
- Refresh token family tracking
- RBAC middleware

**Build Guide Reference:** Section 3.2.1 (Authentication Service), Section 7.1.1 (Auth Endpoints), Section 9.1.2 (Authorization), Section 9.1.3 (Session Management)

**API Endpoints to Implement:**

```
POST   /api/v1/auth/oauth/{provider}  # Google, GitHub
POST   /api/v1/auth/forgot-password
POST   /api/v1/auth/reset-password
POST   /api/v1/auth/verify-email
POST   /api/v1/auth/resend-verification
PUT    /api/v1/auth/password
DELETE /api/v1/users/me
```

**How to Build:**

1. Use NestJS Service Template for auth services (for now skip this process)
2. Use NestJS Controller Template for auth endpoints (for now skip this process)
3. Reference `system_build_guide.md` for requirements
4. Add OAuth handlers (Passport.js strategies)
5. Implement RBAC guard middleware
6. Implement password change (PUT /auth/password) with current password verification
7. Implement account deletion (DELETE /users/me):
   - Soft-delete: set `users.status = 'deleted'`, anonymize PII
   - Trigger `retention-cleanup` job with `mode: "user"`, `hard_delete: false`
   - 30-day grace period for recovery
   - After 30 days: hard-delete all user data, research projects, S3 artifacts

**Refresh Token Family Tracking:**

- Store refresh tokens as hashes in `refresh_tokens` table
- Rotate on every refresh (revoke old, issue new in same `family_id`)
- If revoked token presented again, revoke entire family (sign-out everywhere)
- On subscription tier change, revoke all refresh tokens to force re-auth

**Verification Checklist:**

- [x] OAuth login works for Google and GitHub
- [x] Password reset flow complete
- [x] Email verification works
- [x] Resend verification rate-limited (1 per 60 seconds)
- [x] Password change requires current password
- [x] Account deletion soft-deletes user
- [x] Account deletion triggers retention cleanup job
- [x] Refresh token family tracking works
- [x] Refresh token rotation on use
- [x] RBAC middleware enforces permissions correctly
- [x] Tier change revokes all refresh tokens

**Status:**

- [ ] To-Do
- [ ] In Progress
- [x] Done

---

### Step 14. Real AI Orchestration (Week 4-5)

**Priority:** P0 (Critical Path) | **Effort:** XL | **Dependencies:** Step 13

- Replace mock AI with real implementations
- Build Project Manager AI, Expert AI Framework, 2-3 Expert Agents, Integration AI
- Implement refinement flow, version control, and export functionality
- Add vector cleanup on version updates

**Inputs:**

- `system_build_guide.md` Section 3.1 (Research Orchestration), Section 4.1.10 (Iterative Refinement), Section 5.3 (Refinement Flow)
- `AI_BUILD_STRATEGY.md` Step 3.2
- Expert AI Agent Template

**Outputs:**

- Project Manager AI (real LLM calls)
- Expert AI Agent Framework
- 2-3 Expert Agents (Market Intelligence, Finance, Engineering)
- Integration AI (real synthesis with benchmark score calculation)
- LLM Adapter Service with fallback
- Refinement flow with delta updates
- Version control system
- Export functionality (DOCX/MD/HTML)
- Vector cleanup on version updates

**Build Guide Reference:** Section 3.1 (Research Orchestration), Section 4.1.10 (Iterative Refinement), Section 5.1 (Research Generation Flow), Section 5.3 (Refinement Flow), Section 6.1.3 (AI/ML Layer), Section 8.1.3 (Pinecone)

**API Endpoints to Implement:**

```
POST   /api/v1/research/{id}/refine
GET    /api/v1/research/{id}/versions
POST   /api/v1/research/{id}/rollback
POST   /api/v1/research/{id}/export
```

**Job Queues to Implement:**

- `research:refinements` - Section refinement requests
- `exports:generation` - DOCX/MD/HTML exports

**How to Build:**

1. **LLM Adapter Service** (complex - use detailed prompt)
   - Provider-agnostic interface (`LLMProvider` interface from Section 6.1.3)
   - Fallback chain: OpenAI → Anthropic → Gemini (for cost/availability)
   - Retry rules: only failover on timeout/5xx/provider outage; do not failover on deterministic 4xx validation errors
   - Error handling with exponential backoff
   - Token usage tracking

2. **Project Manager AI** (complex - use detailed prompt)
   - Task decomposition logic (analyze idea complexity, scope, industry)
   - Agent assignment (match sub-tasks to expert agents)
   - Dependency mapping (parallel vs. sequential tasks)
   - Success criteria definition
   - Estimated completion time per task

3. **Expert AI Agent Framework** (complex - use detailed prompt)
   - Base class with common logic
   - Execution engine
   - Result storage in `research_tasks` table (result_data JSONB + markdown_report TEXT)
   - Error handling and retries

4. **Expert Agents** (use Expert AI Agent Template)
   - Copy template, customize domain
   - Implement domain-specific prompts
   - Test individually
   - Return structured JSON + Markdown report

5. **Integration AI** (complex - use detailed prompt)
   - Synthesis logic (holistic reading, gap identification)
   - Cross-reference generation
   - Executive summary generation
   - Next steps generation
   - **Benchmark score calculation** (5 dimensions: market_viability, implementation_difficulty, competitive_advantage, financial_feasibility, overall_success_probability)
   - Store scores in `benchmark_scores` table with reasoning JSONB

6. **Refinement Flow** (use detailed prompt)
   - `POST /research/{id}/refine` endpoint
   - Identify affected agents for requested sections
   - Check cache for unchanged sections (reuse from `research_tasks`)
   - Re-run only affected agents
   - Integration AI updates only changed sections
   - Increment version number
   - Create new `report_versions` row with `parent_report_version_id`
   - **Vector cleanup**: Delete Pinecone vectors where `report_version_id = previous_version_id`
   - Delete corresponding `mrp_chunks` rows from PostgreSQL
   - Generate fresh embeddings via `embeddings:generate` queue

7. **Version Control** (use detailed prompt)
   - `GET /research/{id}/versions` - List all versions with metadata
   - `POST /research/{id}/rollback` - Rollback to specific version
   - Store version history in `report_versions` table
   - Maintain parent_version_id relationships

8. **Export Functionality** (use detailed prompt)
   - `POST /research/{id}/export` endpoint
   - Support formats: DOCX, MD, HTML
   - Use `exports:generation` queue for async processing
   - Store exports as `attachments` with `kind=export`
   - Return presigned S3 URL for download

**AI Prompt for Complex Components:**

```
I'm implementing [Component Name] for ResearchX.

Reference: docs/system_build_guide.md Section [X]

This is a complex component requiring detailed implementation.

Requirements:
[List specific requirements from build guide]

Use [Template Name] as base if applicable.
Follow patterns from skeleton code.
```

**Verification Checklist:**

- [x] Project Manager AI generates valid task lists
- [x] Expert AI Framework executes agents correctly
- [x] Expert Agents return structured output
- [x] Integration AI synthesizes coherent reports
- [x] Benchmark scores calculated and stored correctly
- [x] LLM fallback works (OpenAI → Anthropic → Gemini)
- [x] Full research flow works with real AI
- [x] Refinement flow updates only requested sections
- [x] Version history tracks all iterations
- [x] Rollback restores previous version correctly
- [x] Vector cleanup removes old embeddings on version update
- [x] Export generates DOCX/MD/HTML successfully
- [x] Export files stored in S3 and accessible via presigned URLs

**Status:**

- [ ] To-Do
- [ ] In Progress
- [x] Done

---

### Step 14.5. Files & Uploads Service

**Priority:** P0 (Critical Path) | **Effort:** S | **Dependencies:** Step 14

- Implement file upload functionality with S3 presigned URLs
- Handle attachment metadata storage

**Inputs:**

- `system_build_guide.md` Section 7.1.8 (Files & Uploads Endpoints), Section 8.1.4 (AWS S3)

**Outputs:**

- S3 presigned URL generation
- File upload completion flow
- Attachment metadata storage

**Build Guide Reference:** Section 7.1.8 (Files & Uploads Endpoints), Section 8.1.4 (AWS S3)

**API Endpoints to Implement:**

```
POST   /api/v1/files/presign-upload        # returns S3 presigned URL + attachment_id
POST   /api/v1/files/complete-upload       # finalize metadata, optional checksum validation
GET    /api/v1/files/{attachmentId}        # metadata (authz enforced)
```

**How to Build:**

1. Use NestJS Service Template for files service - for now skip this process and create your own
2. Use NestJS Controller Template for endpoints - for now skip this process and create your own
3. Implement S3 presigned URL generation:
   - Generate presigned POST policy with expiration (15 minutes)
   - Enforce exact key, exact content type, and `content-length-range` in the S3 POST policy
   - Configure bucket CORS for browser direct uploads: allow only configured frontend origins, allow `POST`, `GET`, and `HEAD`, allow required upload headers, and expose `ETag`
   - Create `attachments` row with `kind=user_upload`, `status=pending`
   - Return presigned POST URL, form fields, and `attachment_id` to client
4. Implement upload completion:
   - Validate file size, type, checksum (optional)
   - Update `attachments` row with final metadata using a conditional `pending` → `completed` transition
   - Set `status=completed`
5. Implement file retrieval:
   - Check user has centralized attachment capability on the research project
   - Return attachment metadata
   - Optionally return presigned GET URL for download
6. Local development must use LocalStack S3 via AWS SDK endpoint configuration:
   - `AWS_ENDPOINT_URL=http://localhost:4566`
   - `S3_FORCE_PATH_STYLE=true`
   - Keep files service and worker interfaces unchanged so AWS production switch is env-only
7. Files authorization policy:
   - `owner`/`editor`: upload and complete user uploads
   - `owner`/`editor`/`viewer`: read attachment metadata and request download URLs
   - `commenter`: no attachment upload/read/download access
8. Abuse and lifecycle controls:
   - Presign requests are Redis rate-limited per user
   - Pending uploads are capped per user and project under a short Redis lock so concurrent presign requests cannot bypass limits
   - Pending upload caps only count active pending rows inside `FILES_PENDING_UPLOAD_TTL_SECONDS`; abandoned/expired presigns must not block users indefinitely
   - Stale pending uploads are marked `failed` and their S3 objects are deleted by the files cleanup service; cleanup lock failures must not prevent API startup
   - User uploads reject active content types such as `text/html` and `image/svg+xml` unless a future sanitizer and isolated serving policy are introduced

**S3 Bucket Structure:**

```
researchx-prod-documents/
├── attachments/{research_id}/
│   ├── upload1.pdf
│   └── upload2.png
```

**Verification Checklist:**

- [x] Presigned URL generation works
- [x] Client can upload file to S3
- [x] Upload completion updates metadata
- [x] File retrieval enforces authorization
- [x] Checksum validation works (if implemented)
- [x] File size limits enforced

**Status:**

- [ ] To-Do
- [ ] In Progress
- [x] Done (LocalStack-backed)

---

### Step 15. Remaining Expert Agents (Week 6)

**Priority:** P0 (Critical Path) | **Effort:** M | **Dependencies:** Step 14

- Add remaining Expert AI Agents using template

**Inputs:**

- Expert AI Agent Template
- `system_build_guide.md` Section 3.1.2

**Outputs:**

- Consumer Psychology AI
- Legal/Policy AI
- Marketing AI
- Risk Analysis AI
- OSINT AI (Premium+)

**How to Build:**

1. Use the ready-to-use **AI Prompt for Remaining Expert Agents** in `AI_BUILD_STRATEGY.md` § 3.4 (follows existing Market Intelligence, Finance, Engineering agent pattern).
2. Implement the five missing agents: Consumer Psychology, Legal/Policy, Marketing, Risk Analysis, OSINT (Premium+).
3. Copy pattern from `backend/src/modules/ai/agents/implementations/market-intelligence-agent.ts` (and finance-agent, engineering-agent); wire each in `agent-initializer.service.ts` and remove from mock list.
4. Test individually, then integrate with orchestration.

**Verification Checklist:**

- [x] All agents execute successfully
- [x] Agents return domain-appropriate output
- [x] Agents integrate with orchestration flow
- [x] OSINT AI restricted to Premium+ tier

**Status:**

- [ ] To-Do
- [ ] In Progress
- [x] Done

---

### Step 16. Collaboration Features (Week 7)

**Priority:** P1 (MVP Required) | **Effort:** M | **Dependencies:** Step 13

- Add team invites, comments, activity feed, WebSocket

**Inputs:**

- `system_build_guide.md` Section 3.4 (Collaboration), Section 5.2 (Collaborative Editing Flow), Section 7.1.3 (Collaboration Endpoints), Section 7.2 (WebSocket Endpoints)
- Templates from Step 12

**Outputs:**

- Team management endpoints
- Comment system with threading
- Activity logging
- WebSocket real-time updates

**Build Guide Reference:** Section 3.4 (Collaboration), Section 5.2 (Collaborative Editing Flow), Section 7.1.3 (Collaboration Endpoints), Section 7.2 (WebSocket Endpoints)

**API Endpoints to Implement:**

```
POST   /api/v1/research/{id}/invite
POST   /api/v1/research/invites/accept
POST   /api/v1/research/{id}/invites/{inviteId}/revoke
POST   /api/v1/research/{id}/invites/{inviteId}/resend
GET    /api/v1/research/{id}/members
PUT    /api/v1/research/{id}/members/{userId}/role
DELETE /api/v1/research/{id}/members/{userId}
POST   /api/v1/research/{id}/comments
GET    /api/v1/research/{id}/comments
PUT    /api/v1/research/{id}/comments/{commentId}
DELETE /api/v1/research/{id}/comments/{commentId}
GET    /api/v1/research/{id}/activity
```

**WebSocket Endpoints to Implement:**

```
Socket.io path: /ws
Namespace: /research/{id}/progress        # Real-time progress updates
Namespace: /research/{id}/collaboration   # Live collaboration events
Namespace: /notifications                 # User notifications
```

**WebSocket Events:**

- `comment:created`, `comment:updated`, `comment:deleted`
- `member:joined`, `member:left`, `member:role_changed`
- `activity:new`
- `progress_update`

**How to Build:**

1. Use the ready-to-use **AI Prompt for Collaboration Features** in `AI_BUILD_STRATEGY.md` § 3.5 (comprehensive prompt covering all endpoints, WebSocket, Redis Pub/Sub, activity logging).
2. Implement team invite system:
   - Invite tokens: Generate 32-byte random, hash with bcrypt (cost 12), store ONLY hash in `project_invites.token_hash`
   - Accepting invite: validates token hash + `expires_at` + `status=pending`
   - Creates/activates `team_members` row, sets invite `status=accepted`
   - Revoke/resend allowed for `owner` only; `resend` generates new token (revokes old)
3. Implement comments system with threading (`parent_comment_id`), soft delete (`deleted_at`), resolve status.
4. Implement activity logging service that logs all significant actions (invite, accept, role change, comment CRUD, member remove).
5. **WebSocket Implementation (Socket.io + Redis Pub/Sub):**
   - Client MUST connect with Socket.io `path: '/ws'` and namespace `/research/{id}/progress`, `/research/{id}/collaboration`, or `/notifications`.
   - Client passes JWT in Socket.io `auth.token` or query `token`.
   - Server validates JWT and checks project read capability for project namespaces.
   - Invalid/expired token: structured `connect_error` `{ code: 4001, message: 'Unauthorized' }`.
   - Unauthorized project access: structured `connect_error` `{ code: 4003, message: 'Forbidden' }`.
   - Room naming: `research:{project_id}` for project namespaces and `user:{user_id}:notifications` for notifications
   - Use Redis Pub/Sub for cross-server WebSocket distribution:
     - Publish events to Redis channels: `collaboration:{research_project_id}`, `progress:{research_project_id}`, `notifications:{user_id}`
     - WebSocket gateway subscribes to Redis channels and broadcasts to Socket.io rooms
   - Broadcast events: comment:created/updated/deleted, member:joined/left/role_changed, activity:new, progress_update
6. Reference build guide sections 3.4, 5.2, 7.1.3, 7.2 for detailed specifications.

**Verification Checklist:**

- [x] Invite email sends correctly
- [x] Invite acceptance creates team member
- [x] Role changes persist and enforce correctly
- [x] Comments support threading
- [x] Activity feed shows all actions
- [x] WebSocket connects with JWT authentication
- [x] WebSocket broadcasts to all room members
- [x] WebSocket events deliver correctly
- [x] Redis Pub/Sub works for cross-server distribution

**Status:**

- [ ] To-Do
- [ ] In Progress
- [x] Done

---

### Step 17. Billing & Subscriptions (Week 8)

**Priority:** P1 (MVP Required) | **Effort:** M | **Dependencies:** Step 13

- Integrate Stripe, implement tier enforcement, handle webhooks

**Inputs:**

- `system_build_guide.md` Section 3.2.3 (Subscription Management), Section 7.1.7 (Billing Endpoints), Section 9.1.3 (Session Management)
- Templates from Step 12

**Outputs:**

- Stripe subscription endpoints
- Webhook handler with idempotency
- Tier enforcement middleware
- Usage limit tracking
- Retention policy enforcement

**Build Guide Reference:** Section 3.2.3 (Subscription Management), Section 7.1.7 (Billing Endpoints), Section 8.3.2 (Data Retention Policy)

**API Endpoints to Implement:**

```
POST   /api/v1/billing/subscribe
PUT    /api/v1/billing/update
POST   /api/v1/billing/cancel
GET    /api/v1/billing/subscription
GET    /api/v1/billing/invoices
POST   /api/v1/billing/webhooks/stripe
```

**Tier Limits to Enforce:**
| Tier | Researches/Month | Retention | Chat Messages |
|------|------------------|-----------|---------------|
| Free | 1 | 7 days | 50/project |
| Basic | 5 | 6 months | 500/project |
| Premium | Unlimited | 2 years | 5,000/project |
| Enterprise | Custom | Custom | Unlimited |

**How to Build:**

1. Use NestJS Service Template for billing service
2. Use NestJS Controller Template for endpoints
3. Implement Stripe checkout session creation
4. Implement subscription management (upgrade, downgrade, cancel)
5. Implement webhook handler:
   - Verify `stripe-signature` header using `STRIPE_WEBHOOK_SECRET`
   - Store raw request body for signature verification (do not parse JSON first)
   - Check `stripe_events.stripe_event_id` for idempotency
   - Supported events: `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.payment_failed`
6. **Tier Enforcement Middleware:**
   - Check user's subscription tier from `subscriptions` table (cache in Redis for 1 hour)
   - Enforce research submission limits (check monthly count)
   - Enforce chat message limits (check per-project count)
   - Return 403 with upgrade prompt if limit exceeded
   - Track usage in database (optional `usage_counters` table or derive from `research_projects`, `chat_messages`)
7. **On Subscription Change:**
   - Revoke all refresh tokens in user's family (force re-auth with updated tier)
   - Update JWT claims with new tier on next login
8. **Retention Policy:**
   - Track retention period per tier
   - Schedule `retention-cleanup` job daily (see Step 19.5)

**Verification Checklist:**

- [x] Stripe checkout creates subscription
- [x] Webhook handles all supported events
- [x] Webhook signature verification works
- [x] Idempotency prevents duplicate processing
- [x] Tier limits enforced on protected routes
- [x] Research submission limits enforced
- [x] Chat message limits enforced
- [x] Upgrade grants immediate access
- [x] Downgrade enforced at period end
- [x] Subscription change revokes refresh tokens

**Status:**

- [ ] To-Do
- [ ] In Progress
- [x] Done-mocked

**Validation Notes (2026-04-19):**

- Billing guards were wired into `Research`, `Chat`, `Monitoring`, and `Collaboration` controllers for tier/feature/usage enforcement.
- Backend gates are green after the billing integration: `typecheck`, `build`, `test`, and billing-module ESLint.
- Stripe preflight passed: provider fail-fast on missing `STRIPE_SECRET_KEY`, provider bootstrap succeeds when Stripe env keys are present, and invalid webhook signatures are rejected.
- Required Stripe env keys are present in `.env`; switching to Stripe remains an environment rollout step with real Stripe credentials.
- Stripe hardening applied: `POST /billing/subscribe` no longer grants tier immediately in Stripe mode; it now returns a checkout session URL and persists `checkout_pending` state until a verified Stripe webhook activates the subscription.

---

### Step 18. Chat (RAG) & Monitoring (Week 9)

**Priority:** P1 (MVP Required) | **Effort:** M | **Dependencies:** Steps 14, 15

- Build RAG system, monitoring workers, alert system

**Inputs:**

- `system_build_guide.md` Section 4.1.8 (AI Research Assistant), Section 4.1.12 (Live Market Monitoring), Section 5.4 (AI Chat Flow), Section 7.1.5 (AI Chat Assistant Endpoints), Section 7.1.6 (Monitoring Endpoints)
- Templates from Step 12

**Outputs:**

- Pinecone integration
- Embedding generation worker
- RAG chat endpoint
- Monitoring workers
- Alert system

**Build Guide Reference:** Section 4.1.8 (AI Research Assistant), Section 4.1.12 (Live Market Monitoring), Section 5.4 (AI Chat Flow), Section 8.1.3 (Pinecone)

**API Endpoints to Implement:**

```
POST   /api/v1/research/{id}/chat
GET    /api/v1/research/{id}/chat/history
DELETE /api/v1/research/{id}/chat/history
POST   /api/v1/research/{id}/monitoring/enable
PUT    /api/v1/research/{id}/monitoring/preferences
DELETE /api/v1/research/{id}/monitoring/disable
GET    /api/v1/research/{id}/monitoring/alerts
PUT    /api/v1/research/{id}/monitoring/alerts/{alertId}/read
```

**Job Queues to Implement:**

- `embeddings:generate` - Chunk and embed MRP content
- `monitoring:scrape` - Web scraping tasks
- `digests:weekly` - Weekly alert digests
- `notifications:email` - Email delivery

**How to Build:**

1. **RAG System:**
   - Use BullMQ Worker Template for embedding worker
   - Chunking strategy: section-based, 1000 tokens max, 50 token overlap
   - Embedding: Google Gemini `text-embedding-004` (768 dimensions), matching `system_build_guide.md` Section 0 canonical provider defaults
   - Store chunk metadata in `mrp_chunks` table, vectors in Pinecone
   - Retrieval: top-k=3-5, cosine similarity
   - Chat: Gemini through the provider-agnostic LLM adapter with temperature 0.3 (for factual accuracy)
   - Store chat history in `chat_messages` table
   - Bind retrieval to the latest ready/degraded `report_versions` row and return deterministic source metadata with every answer

2. **Monitoring System:**
   - Use BullMQ Worker Template for monitoring workers
   - Use NestJS Service Template for monitoring service
   - Web scraping: Playwright for dynamic sites, Cheerio for static
   - Store monitoring preferences in `monitoring_configs` and first-class target/runtime state in `monitoring_targets`
   - Store alerts in `monitoring_alerts` with deterministic fingerprints to suppress duplicates
   - Schedule `monitoring:scrape` jobs based on user preferences using ID-only queue payloads
   - Generate alerts when thresholds hit and update per-target success/failure state
   - Send typed email notifications via `notifications:email` queue

3. **Weekly Digests:**
   - Schedule `digests:weekly` job (cron: every Monday)
   - Aggregate alerts from past week per user
   - Generate digest email
   - Send via `notifications:email` queue

**Verification Checklist:**

- [x] Embeddings generate after report completion
- [x] Chat retrieves relevant context
- [x] Chat responses cite sources
- [x] Chat history persists correctly
- [x] Monitoring config saves preferences
- [x] Scraper workers execute on schedule
- [x] Alerts generate when thresholds hit
- [x] Email notifications deliver
- [x] Weekly digests generate and send

**Remediation Evidence (2026-05-17):**

- Added DTO validation for chat history, monitoring preferences, and alert filters.
- Added normalized `monitoring_targets`, alert fingerprints, typed queue payload schemas, deterministic RAG source metadata, and canonical Gemini embedding/chat contract.
- Added project-level frontend Chat and Monitoring panels; remaining frontend UX/test work is deferred by user scope decision.
- Verification passed: backend typecheck/build; monitoring, digest, and email worker typecheck/build/start; focused backend and worker unit/integration tests; migration validation; MailHog SMTP integration smoke.
- Focused backend and worker coverage now clears the 90% gate for the current backend/worker scope: backend branches 92.48%, monitoring worker branches 92.63%, digest worker branches 100%, email worker branches 91.86%.

**Status:**

- [ ] To-Do
- [ ] In Progress
- [x] Done

---

### Step 19. Retention Cleanup System

**Priority:** P1 (MVP Required) | **Effort:** S | **Dependencies:** Step 17

- Implement data retention enforcement per tier
- Clean up expired research projects and S3 artifacts

**Inputs:**

- `system_build_guide.md` Section 8.3.2 (Data Retention Policy), Section 7.3.4 (Job Payloads - retention-cleanup)

**Outputs:**

- Retention cleanup worker
- Scheduled cleanup jobs
- Per-user deletion support

**Build Guide Reference:** Section 8.3.2 (Data Retention Policy), Section 7.3.4 (Job Payloads)

**Job Queue to Implement:**

- `retention-cleanup` - Data retention enforcement

**How to Build:**

1. Use BullMQ Worker Template for retention cleanup worker
2. **Mode 1: Per-user deletion** (triggered by `DELETE /users/me`):
   - If `hard_delete: false`: Soft-delete and anonymize PII
   - If `hard_delete: true` (30 days later): Permanently delete all user data including S3 artifacts
3. **Mode 2: Batch cleanup** (daily cron, one job per tier):
   - Query expired `research_projects` by tier and `created_at`
   - Process in batches (default batch_size: 100)
   - Persist a `RetentionCleanupRun` ledger row per cleanup subject using `job_id` plus subject as the idempotency key.
   - Delete expired projects and associated data only after required S3 and Pinecone cleanup succeeds or is explicitly not applicable:
     - `research_projects` rows
     - `research_tasks` rows
     - `report_versions` rows
     - `attachments` rows
     - S3 artifacts (MRP PDFs, exports, uploads)
     - Pinecone vectors (via metadata filter)
     - `mrp_chunks` rows
     - `chat_messages` rows
     - `comments` rows
     - `activity_log` rows
     - `monitoring_configs` rows
     - `monitoring_alerts` rows
4. **Retention Periods:**
   - Free: 7 days
   - Basic: 6 months
   - Premium: 2 years
   - Enterprise: Custom (no automatic cleanup)

**Verification Checklist:**

- [x] Per-user deletion soft-deletes correctly
- [x] Per-user deletion hard-deletes after 30 days
- [x] Batch cleanup processes expired projects
- [x] S3 artifacts deleted correctly
- [x] Pinecone vectors deleted correctly
- [x] Database cleanup is complete
- [x] No orphaned records remain

**Status:**

- [ ] To-Do
- [ ] In Progress
- [x] Done

---

### Step 19.1 Colab on Research

### Step 19.2 Frontend Polish (Week 10+)

**Priority:** P1 (MVP Required) | **Effort:** L | **Dependencies:** Steps 13-18

- Add shadcn/ui components, better UX, charts, mobile responsiveness

**Inputs:**

- `system_build_guide.md` Section 6.1.1
- Frontend Page Template

**Outputs:**

- Complete React SPA with all pages
- shadcn/ui components
- Charts and visualizations
- Mobile responsive design

**Build Guide Reference:** Section 6.1.1 (Frontend Tech), Section 2.2.1 (Frontend Layer)

**How to Build:**

1. Use Frontend Page Template for all pages
2. Add shadcn/ui components gradually
3. Implement charts with Recharts
4. Add mobile responsiveness
5. Polish UX based on testing

**Verification Checklist:**

- [ ] All pages render without errors
- [ ] UI is professional and modern
- [ ] Charts render correctly
- [ ] Mobile layout works
- [ ] Accessibility standards met

**Status:**

- [ ] To-Do
- [ ] In Progress
- [x] Done
- [ ] Test/Finalize

---

## Phase 5: Integration & Testing

_Verify all implementations and ensure system-wide quality._

**Strategy Reference:** `docs/AI_BUILD_STRATEGY.md` Quality Gates

---

### Step 20. Verify Each Implementation

**Priority:** P1 (MVP Required) | **Effort:** M | **Dependencies:** Steps 13-19

- Validate each component against requirements
- Ensure interface contracts are honored
- Fix issues before proceeding

**Inputs:**

- Implemented components (Steps 13-19)
- `system_build_guide.md` (requirements)

**Outputs:**

- Verification results per component
- Bug fixes applied
- Additional tests added

**Build Guide Reference:** Section 14.4 (Component Verification Checklist)

**Verification Checklist:**

- [x] All components work in isolation
- [x] Interface contracts match build guide exactly(current build guide may has some issue but get the ideally intended component)
- [x] Error handling covers all cases
- [x] 80%+ code coverage achieved
- [x] No critical issues remain
- [x] production grade
- [x] unit tests all passing with 90% coverage

**Status:**

- [ ] To-Do
- [ ] In Progress
- [x] Done

---

### Step 21. Integrate Components

**Priority:** P1 (MVP Required) | **Effort:** M | **Dependencies:** Step 20

- Wire all components together
- Test integration continuously
- Validate end-to-end flows

**Inputs:**

- Verified components

**Outputs:**

- Fully integrated system
- Integration test suite
- Documented configuration

**Build Guide Reference:** Section 5 (Data Flow & System Integration)

**End-to-End Flows to Verify:**

1. User registration → email verification → login
2. Research submission → orchestration → PDF generation → download
3. Refinement request → delta update → new version
4. Team invite → accept → comment → WebSocket broadcast
5. Chat message → RAG retrieval → response
6. Subscription → tier enforcement → limit hit → upgrade prompt

**Verification Checklist:**

- [ ] All environment variables documented and set
- [ ] All flows from Section 5 work end-to-end
- [ ] Error propagation works correctly
- [ ] WebSocket events flow to clients
- [ ] Job queues process reliably

**Status:**

- [ ] To-Do
- [ ] In Progress
- [ ] Done

---

### Step 22. System Testing

**Priority:** P1 (MVP Required) | **Effort:** L | **Dependencies:** Step 21

- Run comprehensive E2E test suite
- Execute load/performance tests
- Fix any issues found

**Inputs:**

- Fully integrated system

**Outputs:**

- E2E test results
- Performance test results
- Issues fixed

**Build Guide Reference:** Section 12 (Validation & Testing Strategy), Section 10.1 (Performance Metrics)

**Test Types:**

1. **E2E Tests (Playwright)**
   - All critical user flows
   - Cross-browser testing

2. **Load Tests (k6)**
   - 100 concurrent users baseline
   - 200 concurrent users stress

3. **Performance Targets:**
   - API response (p95): < 500ms
   - PDF generation: < 5 minutes
   - WebSocket latency: < 100ms

**Verification Checklist:**

- [ ] All E2E tests pass
- [ ] Performance targets met
- [ ] No critical bugs found
- [ ] Load test completes without errors

**Status:**

- [ ] To-Do
- [ ] In Progress
- [ ] Done

---

## Phase 6: Deployment

_Deploy to staging and then production._

---

### Step 23. Deploy to Staging Environment

**Priority:** P1 (MVP Required) | **Effort:** M | **Dependencies:** Step 22

- Set up staging infrastructure
- Deploy all services
- Run smoke tests
- Validate with real external APIs (sandbox mode)

**Inputs:**

- Tested system
- Infrastructure code (Terraform)

**Outputs:**

- Running staging environment
- Smoke test results
- Staging documentation

**Build Guide Reference:** Section 13.1.2 (Environment Configuration)

**Infrastructure to Set Up:**

- ECS Fargate cluster
- RDS PostgreSQL (smaller instance for staging)
- ElastiCache Redis
- S3 bucket
- CloudFront distribution

<details>
<summary>How to automate this step with an LLM</summary>

- System prompt:

```text
You are a DevOps Engineer.
Create:
1. Terraform modules for staging environment
2. CI/CD pipeline for deployment
3. Smoke test script
4. Staging environment documentation

Use AWS services as specified in Section 13.1.1.
Smaller instance sizes for staging.
```

</details>

**Verification Checklist:**

- [ ] All services deploy successfully
- [ ] Database migrations run
- [ ] Health checks pass
- [ ] Smoke tests pass
- [ ] External API integrations work (sandbox)
- [ ] SSL certificates configured

**Status:**

- [ ] To-Do
- [ ] In Progress
- [ ] Done

---

### Step 24. Deploy to Production

**Priority:** P1 (MVP Required) | **Effort:** L | **Dependencies:** Step 23

- Set up production infrastructure (Multi-AZ)
- Deploy all services
- Configure monitoring and alerting
- Create runbook and rollback plan

**Inputs:**

- Validated staging deployment
- Production configuration

**Outputs:**

- Running production environment
- Monitoring dashboards
- Operational documentation

**Build Guide Reference:** Section 13 (Deployment & Operations)

**Production Checklist:**

- [ ] Multi-AZ deployment
- [ ] Database read replicas
- [ ] Auto-scaling configured
- [ ] WAF enabled
- [ ] Secrets in Secrets Manager
- [ ] Monitoring dashboards created
- [ ] Alerting configured
- [ ] Runbook documented
- [ ] Rollback procedure tested

<details>
<summary>How to automate this step with an LLM</summary>

- System prompt:

```text
You are a DevOps Engineer deploying to production.
Create:
1. Production Terraform with Multi-AZ
2. Blue-green deployment configuration
3. Monitoring dashboards (Datadog)
4. Alert rules per Section 13.2.2
5. Release checklist
6. Runbook for common operations

Follow Section 13 for all requirements.
```

</details>

**Verification Checklist:**

- [ ] All production infrastructure deployed
- [ ] DNS configured
- [ ] SSL certificates valid
- [ ] Health checks passing
- [ ] Monitoring dashboards show data
- [ ] Alerts firing correctly (test alert)
- [ ] Runbook complete
- [ ] Rollback procedure documented

**Status:**

- [ ] To-Do
- [ ] In Progress
- [ ] Done

---

## Appendix A: Component Dependency Graph

```
┌─────────────────────────────────────────────────────────────────┐
│                    FOUNDATION (Step 7)                           │
│  Database Schema │ Shared Types │ Health Endpoints              │
└─────────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│                 AUTH & AUTHORIZATION (Step 8, 13)                │
│  JWT │ OAuth │ RBAC │ Sessions │ Password Change │ Deletion    │
└─────────────────────────────────────────────────────────────────┘
                              │
              ┌───────────────┼───────────────┐
              ▼               ▼               ▼
┌─────────────────┐ ┌─────────────────┐ ┌─────────────────┐
│ COLLABORATION   │ │    BILLING      │ │   RESEARCH      │
│     (Step 16)   │ │     (Step 17)   │ │ ORCHESTRATION   │
│                 │ │                 │ │     (Step 14)   │
│ Invites, RBAC   │ │ Stripe, Tiers   │ │ AI Agents       │
│ Comments        │ │ Limits          │ │ Job Queues      │
│ WebSocket       │ │ Retention       │ │ Refinement      │
└─────────────────┘ └─────────────────┘ └─────────────────┘
                                              │
                                              ▼
                              ┌─────────────────────────────────┐
                              │      REPORT GENERATION (Step 14) │
                              │ Templates │ PDF │ Versions │ S3 │
                              │ Exports │ Vector Cleanup         │
                              └─────────────────────────────────┘
                                              │
                                              ▼
                              ┌─────────────────────────────────┐
                              │   CHAT & MONITORING (Step 18)   │
                              │ RAG │ Pinecone │ Alerts         │
                              └─────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────┐
│                    FRONTEND (Step 10, 19)                        │
│  Basic UI (Step 10) │ Full SPA (Step 19)                        │
└─────────────────────────────────────────────────────────────────┘
```

---

## Phase 5: Integration & Testing

_Verify all implementations and ensure system-wide quality._

**Strategy Reference:** `docs/AI_BUILD_STRATEGY.md` Quality Gates

---

### Step 20. Verify Each Implementation

**Priority:** P1 (MVP Required) | **Effort:** M | **Dependencies:** Steps 13-19

- Validate each component against its builder prompt
- Ensure interface contracts are honored
- Fix issues before proceeding

**Inputs:**

- Implemented components
- `Component_Builder_Prompts/`

**Outputs:**

- Verification results per component
- Bug fixes applied
- Additional tests added

**Build Guide Reference:** Section 14.4 (Component Verification Checklist)

<details>
<summary>How to automate this step with an LLM</summary>

- System prompt:

```text
You are a Code Reviewer and QA Engineer.
For each implemented component:
1. Compare implementation to builder prompt
2. Verify interface contracts match exactly
3. Check error handling and edge cases
4. Identify missing tests
5. Propose fixes with exact code changes

Output: Issue list with severity, fixes, and test additions.
```

</details>

**Verification Checklist:**

- [ ] All acceptance criteria met per builder prompt
- [ ] Interface contracts match build guide exactly
- [ ] Error handling covers all cases
- [ ] 80%+ code coverage achieved
- [ ] No critical issues remain

**Status:**

- [ ] To-Do
- [ ] In Progress
- [ ] Done

---

### Step 21. Integrate Components

**Priority:** P1 (MVP Required) | **Effort:** M | **Dependencies:** Step 20

- Wire all components together
- Test integration continuously
- Validate end-to-end flows

**Inputs:**

- Verified components

**Outputs:**

- Fully integrated system
- Integration test suite
- Documented configuration

**Build Guide Reference:** Section 5 (Data Flow & System Integration)

**End-to-End Flows to Verify:**

1. User registration → email verification → login
2. Research submission → orchestration → PDF generation → download
3. Refinement request → delta update → new version
4. Team invite → accept → comment → WebSocket broadcast
5. Chat message → RAG retrieval → response
6. Subscription → tier enforcement → limit hit → upgrade prompt

<details>
<summary>How to automate this step with an LLM</summary>

- System prompt:

```text
You are an Integration Engineer.
Define:
1. Environment configuration for integrated system
2. Glue code needed between components
3. Integration tests for all flows in Section 5
4. Safe rollout plan (test each integration point)

Verify backward compatibility and error propagation.
```

</details>

**Verification Checklist:**

- [ ] All environment variables documented and set
- [ ] All flows from Section 5 work end-to-end
- [ ] Error propagation works correctly
- [ ] WebSocket events flow to clients
- [ ] Job queues process reliably

**Status:**

- [ ] To-Do
- [ ] In Progress
- [ ] Done

---

### Step 22. System Testing

**Priority:** P1 (MVP Required) | **Effort:** L | **Dependencies:** Step 21

- Run comprehensive E2E test suite
- Execute load/performance tests
- Fix any issues found

**Inputs:**

- Fully integrated system

**Outputs:**

- E2E test results
- Performance test results
- Issues fixed

**Build Guide Reference:** Section 12 (Validation & Testing Strategy), Section 10.1 (Performance Metrics)

**Test Types:**

1. **E2E Tests (Playwright)**
   - All critical user flows
   - Cross-browser testing

2. **Load Tests (k6)**
   - 100 concurrent users baseline
   - 200 concurrent users stress

3. **Performance Targets:**
   - API response (p95): < 500ms
   - PDF generation: < 5 minutes
   - WebSocket latency: < 100ms

<details>
<summary>How to automate this step with an LLM</summary>

- System prompt:

```text
You are a Test Lead.
Create:
1. E2E test plan with Playwright scripts
2. k6 load test scripts
3. Performance benchmark criteria
4. Test result analysis template

Map tests to PRD requirements.
Include resiliency/chaos test suggestions.
```

</details>

**Verification Checklist:**

- [ ] All E2E tests pass
- [ ] Performance targets met
- [ ] No critical bugs found
- [ ] Load test completes without errors

**Status:**

- [ ] To-Do
- [ ] In Progress
- [ ] Done

---

## Phase 6: Deployment

_Deploy to staging and then production._

---

### Step 23. Deploy to Staging Environment

**Priority:** P1 (MVP Required) | **Effort:** M | **Dependencies:** Step 22

- Set up staging infrastructure
- Deploy all services
- Run smoke tests
- Validate with real external APIs (sandbox mode)

**Inputs:**

- Tested system
- Infrastructure code (Terraform)

**Outputs:**

- Running staging environment
- Smoke test results
- Staging documentation

**Build Guide Reference:** Section 13.1.2 (Environment Configuration)

**Infrastructure to Set Up:**

- ECS Fargate cluster
- RDS PostgreSQL (smaller instance for staging)
- ElastiCache Redis
- S3 bucket
- CloudFront distribution

<details>
<summary>How to automate this step with an LLM</summary>

- System prompt:

```text
You are a DevOps Engineer.
Create:
1. Terraform modules for staging environment
2. CI/CD pipeline for deployment
3. Smoke test script
4. Staging environment documentation

Use AWS services as specified in Section 13.1.1.
Smaller instance sizes for staging.
```

</details>

**Verification Checklist:**

- [ ] All services deploy successfully
- [ ] Database migrations run
- [ ] Health checks pass
- [ ] Smoke tests pass
- [ ] External API integrations work (sandbox)
- [ ] SSL certificates configured

**Status:**

- [ ] To-Do
- [ ] In Progress
- [ ] Done

---

### Step 24. Deploy to Production

**Priority:** P1 (MVP Required) | **Effort:** L | **Dependencies:** Step 23

- Set up production infrastructure (Multi-AZ)
- Deploy all services
- Configure monitoring and alerting
- Create runbook and rollback plan

**Inputs:**

- Validated staging deployment
- Production configuration

**Outputs:**

- Running production environment
- Monitoring dashboards
- Operational documentation

**Build Guide Reference:** Section 13 (Deployment & Operations)

**Production Checklist:**

- [ ] Multi-AZ deployment
- [ ] Database read replicas
- [ ] Auto-scaling configured
- [ ] WAF enabled
- [ ] Secrets in Secrets Manager
- [ ] Monitoring dashboards created
- [ ] Alerting configured
- [ ] Runbook documented
- [ ] Rollback procedure tested

<details>
<summary>How to automate this step with an LLM</summary>

- System prompt:

```text
You are a DevOps Engineer deploying to production.
Create:
1. Production Terraform with Multi-AZ
2. Blue-green deployment configuration
3. Monitoring dashboards (Datadog)
4. Alert rules per Section 13.2.2
5. Release checklist
6. Runbook for common operations

Follow Section 13 for all requirements.
```

</details>

**Verification Checklist:**

- [ ] All production infrastructure deployed
- [ ] DNS configured
- [ ] SSL certificates valid
- [ ] Health checks passing
- [ ] Monitoring dashboards show data
- [ ] Alerts firing correctly (test alert)
- [ ] Runbook complete
- [ ] Rollback procedure documented

**Status:**

- [ ] To-Do
- [ ] In Progress
- [ ] Done

---

## Appendix A: Component Dependency Graph

```
┌─────────────────────────────────────────────────────────────────┐
│                    FOUNDATION (10A)                             │
│  Database Schema │ Shared Types │ Health Endpoints              │
└─────────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│                 AUTH & AUTHORIZATION (10B)                      │
│  JWT │ OAuth │ RBAC │ Sessions                                  │
└─────────────────────────────────────────────────────────────────┘
                              │
              ┌───────────────┼───────────────┐
              ▼               ▼               ▼
┌─────────────────┐ ┌─────────────────┐ ┌─────────────────┐
│ COLLABORATION   │ │    BILLING      │ │   RESEARCH      │
│     (10E)       │ │     (10F)       │ │ ORCHESTRATION   │
│                 │ │                 │ │     (10C)       │
│ Invites, RBAC   │ │ Stripe, Tiers   │ │ AI Agents       │
│ Comments        │ │ Limits          │ │ Job Queues      │
└─────────────────┘ └─────────────────┘ └─────────────────┘
                                              │
                                              ▼
                              ┌─────────────────────────────────┐
                              │      REPORT GENERATION (10D)    │
                              │ Templates │ PDF │ Versions │ S3 │
                              └─────────────────────────────────┘
                                              │
                                              ▼
                              ┌─────────────────────────────────┐
                              │   CHAT & MONITORING (10G)       │
                              │ RAG │ Pinecone │ Alerts         │
                              └─────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────┐
│                    FRONTEND (10H)                               │
│  Can start after 10B, incrementally integrates with backend    │
└─────────────────────────────────────────────────────────────────┘
```

---

## Appendix B: API Endpoint Checklist

Track implementation status of all MVP API endpoints.

### Auth Endpoints

- [ ] `POST /api/v1/auth/register`
- [ ] `POST /api/v1/auth/login`
- [ ] `POST /api/v1/auth/logout`
- [ ] `POST /api/v1/auth/refresh`
- [ ] `POST /api/v1/auth/oauth/{provider}`
- [ ] `GET /api/v1/auth/me`
- [ ] `PUT /api/v1/auth/password`
- [ ] `POST /api/v1/auth/forgot-password`
- [ ] `POST /api/v1/auth/reset-password`
- [ ] `POST /api/v1/auth/verify-email`
- [ ] `POST /api/v1/auth/resend-verification`
- [ ] `DELETE /api/v1/users/me`

### Research Endpoints

- [ ] `POST /api/v1/research/submit`
- [ ] `GET /api/v1/research/{id}`
- [ ] `GET /api/v1/research/{id}/status`
- [ ] `GET /api/v1/research/{id}/download`
- [ ] `POST /api/v1/research/{id}/export`
- [ ] `POST /api/v1/research/{id}/refine`
- [ ] `GET /api/v1/research/{id}/versions`
- [ ] `POST /api/v1/research/{id}/rollback`
- [ ] `GET /api/v1/research/{id}/activity`
- [ ] `GET /api/v1/research/list`
- [ ] `DELETE /api/v1/research/{id}`

### Collaboration Endpoints

- [ ] `POST /api/v1/research/{id}/invite`
- [ ] `POST /api/v1/research/invites/accept`
- [ ] `POST /api/v1/research/{id}/invites/{inviteId}/revoke`
- [ ] `POST /api/v1/research/{id}/invites/{inviteId}/resend`
- [ ] `GET /api/v1/research/{id}/members`
- [ ] `PUT /api/v1/research/{id}/members/{userId}/role`
- [ ] `DELETE /api/v1/research/{id}/members/{userId}`
- [ ] `POST /api/v1/research/{id}/comments`
- [ ] `GET /api/v1/research/{id}/comments`
- [ ] `PUT /api/v1/research/{id}/comments/{commentId}`
- [ ] `DELETE /api/v1/research/{id}/comments/{commentId}`

### Chat Endpoints

- [ ] `POST /api/v1/research/{id}/chat`
- [ ] `GET /api/v1/research/{id}/chat/history`
- [ ] `DELETE /api/v1/research/{id}/chat/history`

### Monitoring Endpoints

- [ ] `POST /api/v1/research/{id}/monitoring/enable`
- [ ] `PUT /api/v1/research/{id}/monitoring/preferences`
- [ ] `DELETE /api/v1/research/{id}/monitoring/disable`
- [ ] `GET /api/v1/research/{id}/monitoring/alerts`
- [ ] `PUT /api/v1/research/{id}/monitoring/alerts/{alertId}/read`

### Billing Endpoints

- [ ] `POST /api/v1/billing/subscribe`
- [ ] `PUT /api/v1/billing/update`
- [ ] `POST /api/v1/billing/cancel`
- [ ] `GET /api/v1/billing/subscription`
- [ ] `GET /api/v1/billing/invoices`
- [ ] `POST /api/v1/billing/webhooks/stripe`

### Files Endpoints

- [ ] `POST /api/v1/files/presign-upload`
- [ ] `POST /api/v1/files/complete-upload`
- [ ] `GET /api/v1/files/{attachmentId}`

### Ops Endpoints

- [ ] `GET /api/v1/health`
- [ ] `GET /api/v1/ready`
- [ ] `GET /api/v1/metrics`

---

## Appendix C: Database Table Checklist

Track implementation status of all database tables from Section 8.1.1.

### Core Tables

- [ ] `users`
- [ ] `subscriptions`
- [ ] `research_projects`
- [ ] `research_tasks`
- [ ] `benchmark_scores`

### Auth Tables

- [ ] `refresh_tokens`
- [ ] `email_verification_tokens`
- [ ] `password_reset_tokens`
- [ ] `oauth_accounts`

### Collaboration Tables

- [ ] `team_members`
- [ ] `project_invites`
- [ ] `comments`
- [ ] `activity_log`

### Reports Tables

- [ ] `attachments`
- [ ] `report_versions`

### Monitoring Tables

- [ ] `monitoring_configs`
- [ ] `monitoring_alerts`
- [ ] `notifications`

### Chat Tables

- [ ] `chat_messages`
- [ ] `mrp_chunks`

### Billing Tables

- [ ] `stripe_events`

---

## Appendix D: Job Queue Checklist

Track implementation status of all BullMQ queues.

- [ ] `research:submissions` - New research project processing
- [ ] `research:tasks` - Individual agent task execution
- [ ] `research:synthesis` - Final synthesis step
- [ ] `research:refinements` - Section refinement requests
- [ ] `pdf:generation` - PDF rendering
- [ ] `exports:generation` - DOCX/MD exports
- [ ] `embeddings:generate` - Chunk and embed for RAG
- [ ] `monitoring:scrape` - Web scraping tasks
- [ ] `digests:weekly` - Weekly alert digests
- [ ] `notifications:email` - Email delivery
- [x] `retention-cleanup` - Data retention enforcement

---

## Appendix E: Environment Variables

Required environment variables for the system. See `.env.example` for full list.

### Core

- `NODE_ENV` - development | staging | production
- `PORT` - API server port
- `DATABASE_URL` - PostgreSQL connection string
- `REDIS_URL` - Redis connection string

### Auth

- `JWT_SECRET` - JWT signing secret
- `JWT_EXPIRES_IN` - Access token expiry (e.g., "1h")
- `REFRESH_TOKEN_EXPIRES_IN` - Refresh token expiry (e.g., "30d")
- `GOOGLE_CLIENT_ID` - Google OAuth client ID
- `GOOGLE_CLIENT_SECRET` - Google OAuth secret
- `GITHUB_CLIENT_ID` - GitHub OAuth client ID
- `GITHUB_CLIENT_SECRET` - GitHub OAuth secret

### AI/LLM

- `OPENAI_API_KEY` - OpenAI API key
- `ANTHROPIC_API_KEY` - Anthropic API key
- `PINECONE_API_KEY` - Pinecone API key
- `PINECONE_ENVIRONMENT` - Pinecone environment
- `PINECONE_INDEX_NAME` - Pinecone index name

### Storage

- `AWS_ACCESS_KEY_ID` - AWS access key
- `AWS_SECRET_ACCESS_KEY` - AWS secret key
- `AWS_REGION` - AWS region
- `S3_BUCKET_NAME` - S3 bucket for documents

### Payments

- `STRIPE_SECRET_KEY` - Stripe secret key
- `STRIPE_WEBHOOK_SECRET` - Stripe webhook signing secret
- `STRIPE_PRICE_BASIC` - Stripe price ID for Basic tier
- `STRIPE_PRICE_PREMIUM` - Stripe price ID for Premium tier

### Email

- `SENDGRID_API_KEY` - SendGrid API key
- `FROM_EMAIL` - Default sender email address

### Frontend

- `VITE_API_URL` - Backend API URL
- `VITE_WS_URL` - WebSocket URL

---

_This roadmap serves as the project manager for AI-assisted development of the ResearchX platform. Follow the phases and steps in order, verifying completion before proceeding._
