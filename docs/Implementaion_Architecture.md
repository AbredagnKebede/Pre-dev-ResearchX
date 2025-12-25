# ResearchX Implementation Roadmap

*This document is the project management guide for building the ResearchX system, from initial concept to production deployment. It is designed for AI-assisted solo development using tools like Cursor.*

---

## Quick Reference

### Project Status Dashboard

| Phase | Status | Progress |
|-------|--------|----------|
| Phase 0: Planning & Documentation | Completed | 5/5 steps |
| Phase 1: Development Environment | Not Started | 1/1 steps |
| Phase 2: Working Skeleton | Not Started | 0/5 steps |
| Phase 3: Create Templates | Not Started | 0/1 steps |
| Phase 4: Incremental Feature Building | Not Started | 0/7 steps |
| Phase 5: Integration & Testing | Not Started | 0/3 steps |
| Phase 6: Deployment | Not Started | 0/2 steps |

**Current Phase:** Phase 1 - Development Environment Setup  
**Next Action:** Step 6 - Set up project structure and local infrastructure

**Strategy:** Follow `docs/AI_BUILD_STRATEGY.md` for incremental skeleton-first development approach.

### Technology Stack Summary

| Layer | Technology |
|-------|------------|
| Frontend | React 18, TypeScript, Vite, Tailwind, shadcn/ui, Zustand, TanStack Query |
| Backend | Node.js 20 LTS, NestJS, Prisma, Passport.js |
| Database | PostgreSQL 15, Redis + BullMQ |
| Vector DB | Pinecone |
| LLM Providers | OpenAI (primary), Anthropic (fallback), Google Gemini (fallback-2) |
| Storage | AWS S3 |
| Payments | Stripe |
| Real-time | Socket.io |
| PDF Generation | Puppeteer |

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

| File | Purpose |
|------|---------|
| `Idea.md` | Original vision and concept |
| `ResearchX_PRD.md` | Product requirements |
| `ResearchX_PDR.md` | Technical design |
| `system_build_guide.md` | **Primary implementation reference** |
| `Layers_Guide/` | Layer-specific documentation |
| `components_of_researchx.md` | Component breakdown |
| `Component_Builder_Prompts/` | AI-ready implementation prompts |

---

## Phase 0: Planning & Documentation (COMPLETED)

*All planning steps are complete. These steps established the foundation documents.*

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
- [X] All 7 layers documented
- [X] Interfaces align across adjacent layers
- [X] No conflicting responsibilities between layers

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

*Set up the foundational development environment before implementing any components.*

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

*Build a minimal end-to-end flow to validate architecture before building all features.*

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
- [ ] User can login
- [ ] Dashboard shows research projects
- [ ] User can view project details
- [ ] User can download PDF
- [ ] Basic error handling works

**Status:**
- [ ] To-Do
- [ ] In Progress
- [ ] Done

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
- [ ] E2E test passes
- [ ] All integration points work
- [ ] No critical bugs
- [ ] Architecture validated

**Status:**
- [ ] To-Do
- [ ] In Progress
- [ ] Done

---

## Phase 3: Create Reusable Templates (Week 2)

*Build templates for 80% of components instead of individual prompts.*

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

---

## Phase 4: Incremental Feature Building (Week 3+)

*Build features one at a time, test, integrate, move on. Use templates for 80% of components.*

**Strategy Reference:** `docs/AI_BUILD_STRATEGY.md` Phase 3

---

### Step 13. Real Authentication (Week 3)

**Priority:** P0 (Critical Path) | **Effort:** M | **Dependencies:** Step 12

- Add OAuth, password reset, email verification to skeleton
- Complete refresh token family tracking
- Add RBAC middleware

**Inputs:**
- `system_build_guide.md` Section 3.2.1, 7.1.1
- `AI_BUILD_STRATEGY.md` Step 3.1
- Templates from Step 12

**Outputs:**
- OAuth integration (Google, GitHub)
- Password reset flow
- Email verification
- Refresh token family tracking
- RBAC middleware

**Build Guide Reference:** Section 3.2.1 (Authentication Service), Section 7.1.1 (Auth Endpoints), Section 9.1.2 (Authorization)

**How to Build:**
1. Use NestJS Service Template for auth services
2. Use NestJS Controller Template for auth endpoints
3. Reference `system_build_guide.md` for requirements
4. Add OAuth handlers (Passport.js strategies)
5. Implement RBAC guard middleware

**Verification Checklist:**
- [ ] OAuth login works for Google and GitHub
- [ ] Password reset flow complete
- [ ] Email verification works
- [ ] Refresh token family tracking works
- [ ] RBAC middleware enforces permissions correctly

**Status:**
- [ ] To-Do
- [ ] In Progress
- [ ] Done

---

### Step 14. Real AI Orchestration (Week 4-5)

**Priority:** P0 (Critical Path) | **Effort:** XL | **Dependencies:** Step 13

- Replace mock AI with real implementations
- Build Project Manager AI, Expert AI Framework, 2-3 Expert Agents, Integration AI

**Inputs:**
- `system_build_guide.md` Section 3.1 (Research Orchestration)
- `AI_BUILD_STRATEGY.md` Step 3.2
- Expert AI Agent Template

**Outputs:**
- Project Manager AI (real LLM calls)
- Expert AI Agent Framework
- 2-3 Expert Agents (Market Intelligence, Finance, Engineering)
- Integration AI (real synthesis)
- LLM Adapter Service with fallback

**Build Guide Reference:** Section 3.1 (Research Orchestration), Section 5.1 (Research Generation Flow), Section 6.1.3 (AI/ML Layer)

**How to Build:**
1. **LLM Adapter Service** (complex - use detailed prompt)
   - Provider-agnostic interface
   - Fallback chain: OpenAI → Anthropic → Gemini
   - Error handling and retries

2. **Project Manager AI** (complex - use detailed prompt)
   - Task decomposition logic
   - Agent assignment
   - Dependency mapping

3. **Expert AI Agent Framework** (complex - use detailed prompt)
   - Base class with common logic
   - Execution engine
   - Result storage

4. **Expert Agents** (use Expert AI Agent Template)
   - Copy template, customize domain
   - Implement domain-specific prompts
   - Test individually

5. **Integration AI** (complex - use detailed prompt)
   - Synthesis logic
   - Benchmark score calculation
   - Cross-referencing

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
- [ ] Project Manager AI generates valid task lists
- [ ] Expert AI Framework executes agents correctly
- [ ] 2-3 Expert Agents return structured output
- [ ] Integration AI synthesizes coherent reports
- [ ] LLM fallback works (OpenAI → Anthropic)
- [ ] Full research flow works with real AI

**Status:**
- [ ] To-Do
- [ ] In Progress
- [ ] Done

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
1. Copy Expert AI Agent Template
2. Customize domain-specific logic
3. Implement domain prompts
4. Test individually
5. Integrate with orchestration

**Verification Checklist:**
- [ ] All agents execute successfully
- [ ] Agents return domain-appropriate output
- [ ] Agents integrate with orchestration flow
- [ ] OSINT AI restricted to Premium+ tier

**Status:**
- [ ] To-Do
- [ ] In Progress
- [ ] Done

---

### Step 16. Collaboration Features (Week 7)

**Priority:** P1 (MVP Required) | **Effort:** M | **Dependencies:** Step 13

- Add team invites, comments, activity feed, WebSocket

**Inputs:**
- `system_build_guide.md` Section 3.4, 5.2, 7.1.3
- Templates from Step 12

**Outputs:**
- Team management endpoints
- Comment system with threading
- Activity logging
- WebSocket real-time updates

**Build Guide Reference:** Section 3.4 (Collaboration), Section 5.2 (Collaborative Editing Flow), Section 7.1.3 (Collaboration Endpoints)

**How to Build:**
1. Use NestJS Service Template for collaboration services
2. Use NestJS Controller Template for endpoints
3. Use Frontend Page Template for UI
4. Implement Socket.io rooms per project
5. Reference build guide for invite token rules

**Verification Checklist:**
- [ ] Invite email sends correctly
- [ ] Invite acceptance creates team member
- [ ] Role changes persist and enforce correctly
- [ ] Comments support threading
- [ ] Activity feed shows all actions
- [ ] WebSocket broadcasts to all room members

**Status:**
- [ ] To-Do
- [ ] In Progress
- [ ] Done

---

### Step 17. Billing & Subscriptions (Week 8)

**Priority:** P1 (MVP Required) | **Effort:** M | **Dependencies:** Step 13

- Integrate Stripe, implement tier enforcement, handle webhooks

**Inputs:**
- `system_build_guide.md` Section 3.2.3, 7.1.7
- Templates from Step 12

**Outputs:**
- Stripe subscription endpoints
- Webhook handler with idempotency
- Tier enforcement middleware
- Usage limit tracking

**Build Guide Reference:** Section 3.2.3 (Subscription Management), Section 7.1.7 (Billing Endpoints)

**How to Build:**
1. Use NestJS Service Template for billing service
2. Use NestJS Controller Template for endpoints
3. Implement Stripe checkout and webhooks
4. Add tier enforcement middleware
5. Track usage limits per tier

**Verification Checklist:**
- [ ] Stripe checkout creates subscription
- [ ] Webhook handles all supported events
- [ ] Idempotency prevents duplicate processing
- [ ] Tier limits enforced on protected routes
- [ ] Upgrade grants immediate access

**Status:**
- [ ] To-Do
- [ ] In Progress
- [ ] Done

---

### Step 18. Chat (RAG) & Monitoring (Week 9)

**Priority:** P1 (MVP Required) | **Effort:** M | **Dependencies:** Steps 14, 15

- Build RAG system, monitoring workers, alert system

**Inputs:**
- `system_build_guide.md` Section 4.1.8, 4.1.12, 5.4
- Templates from Step 12

**Outputs:**
- Pinecone integration
- Embedding generation worker
- RAG chat endpoint
- Monitoring workers
- Alert system

**Build Guide Reference:** Section 4.1.8 (AI Research Assistant), Section 4.1.12 (Live Market Monitoring), Section 5.4 (AI Chat Flow)

**How to Build:**
1. Use BullMQ Worker Template for embedding worker
2. Use BullMQ Worker Template for monitoring workers
3. Use NestJS Service Template for chat service
4. Implement Pinecone integration
5. Reference build guide for chunking strategy

**Verification Checklist:**
- [ ] Embeddings generate after report completion
- [ ] Chat retrieves relevant context
- [ ] Chat responses cite sources
- [ ] Monitoring config saves preferences
- [ ] Scraper workers execute on schedule
- [ ] Alerts generate when thresholds hit

**Status:**
- [ ] To-Do
- [ ] In Progress
- [ ] Done

---

### Step 19. Frontend Polish (Week 10+)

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
- [ ] Done

---

## Phase 5: Integration & Testing

*Verify all implementations and ensure system-wide quality.*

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
- [ ] All components work in isolation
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

*Deploy to staging and then production.*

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

**WebSocket Events:**
- `comment:created`, `comment:updated`, `comment:deleted`
- `member:joined`, `member:left`, `member:role_changed`
- `activity:new`

**Testing Requirements:**
- [ ] Integration tests for invite flow
- [ ] Unit tests for RBAC permission checks
- [ ] WebSocket event delivery tests
- [ ] Activity log completeness tests

<details>
<summary>How to automate this step with an LLM</summary>

- System prompt:
```text
You are a Senior Backend Engineer implementing collaboration features.
Build:
1. Invite system with hashed tokens and expiration
2. Role management (owner, editor, viewer, commenter)
3. Comment threads with parent_comment_id
4. Activity logging for all actions
5. Socket.io rooms scoped to research_project_id

Follow the invite token rules in Section 7.1.3.
Use Redis Pub/Sub for cross-server WebSocket distribution.
```

</details>

**Verification Checklist:**
- [ ] Invite email sends correctly
- [ ] Invite acceptance creates team member
- [ ] Role changes persist and enforce correctly
- [ ] Comments support threading
- [ ] Activity feed shows all actions
- [ ] WebSocket broadcasts to all room members
- [ ] @mentions trigger notifications

**Status:**
- [ ] To-Do
- [ ] In Progress
- [ ] Done

---

### Step 10F. Billing & Subscriptions

**Priority:** P1 (MVP Required) | **Effort:** M | **Dependencies:** Step 10B

- Integrate Stripe for subscription management
- Implement tier enforcement middleware
- Handle Stripe webhooks with idempotency

**Inputs:**
- `Component_Builder_Prompts/` (billing components)
- `system_build_guide.md` Section 3.2.3, 7.1.7

**Outputs:**
- Stripe subscription endpoints
- Webhook handler with idempotency
- Tier enforcement middleware
- Usage limit tracking

**Build Guide Reference:** Section 3.2.3 (Subscription Management), Section 7.1.7 (Billing Endpoints), Section 4.0 (FR-060, FR-061, FR-062)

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

**Testing Requirements:**
- [ ] Unit tests for tier limit checking
- [ ] Integration tests for Stripe checkout flow
- [ ] Webhook idempotency tests
- [ ] Test upgrade/downgrade flows

<details>
<summary>How to automate this step with an LLM</summary>

- System prompt:
```text
You are a Senior Backend Engineer implementing Stripe billing.
Build:
1. Stripe checkout session creation
2. Subscription management (upgrade, downgrade, cancel)
3. Webhook handler with stripe-signature verification
4. Idempotency using stripe_events table
5. Tier enforcement middleware

On subscription change, revoke all refresh tokens to force re-auth with updated tier.
Supported webhook events: checkout.session.completed, customer.subscription.updated, customer.subscription.deleted, invoice.payment_failed
```

</details>

**Verification Checklist:**
- [ ] Stripe checkout creates subscription
- [ ] Webhook handles all supported events
- [ ] Idempotency prevents duplicate processing
- [ ] Tier limits enforced on protected routes
- [ ] Upgrade grants immediate access
- [ ] Downgrade enforced at period end

**Status:**
- [ ] To-Do
- [ ] In Progress
- [ ] Done

---

### Step 10G. Chat Assistant & Monitoring

**Priority:** P1 (MVP Required) | **Effort:** L | **Dependencies:** Steps 10C, 10D

- Build RAG system with Pinecone
- Implement chat endpoints with context retrieval
- Create monitoring workers and alert system

**Inputs:**
- `Component_Builder_Prompts/` (chat, monitoring components)
- `system_build_guide.md` Section 3.5, 4.1.8, 4.1.12, 5.4, 7.1.5, 7.1.6

**Outputs:**
- Pinecone integration for embeddings
- Chat endpoint with RAG retrieval
- Monitoring configuration endpoints
- Web scraper workers
- Alert generation and delivery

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

**Testing Requirements:**
- [ ] Unit tests for chunking strategy
- [ ] Integration tests for RAG retrieval
- [ ] Mock embedding generation for tests
- [ ] Alert generation tests

<details>
<summary>How to automate this step with an LLM</summary>

- System prompt:
```text
You are a Senior AI Engineer implementing RAG chat and monitoring.
Build:
1. Chunking: section-based, 1000 tokens max, 50 token overlap
2. Embedding: OpenAI text-embedding-3-small (1536 dims)
3. Retrieval: top-k=3-5, cosine similarity
4. Chat: GPT-4 with temperature 0.3
5. Monitoring: Playwright for dynamic sites, Cheerio for static

Store chunk metadata in mrp_chunks table, vectors in Pinecone.
On new report version, clean up old vectors before generating new ones.
```

</details>

**Verification Checklist:**
- [ ] Embeddings generate after report completion
- [ ] Chat retrieves relevant context
- [ ] Chat responses cite sources
- [ ] Chat history persists correctly
- [ ] Monitoring config saves preferences
- [ ] Scraper workers execute on schedule
- [ ] Alerts generate when thresholds hit
- [ ] Email notifications deliver

**Status:**
- [ ] To-Do
- [ ] In Progress
- [ ] Done

---

### Step 10H. Frontend Development

**Priority:** P0 (Critical Path) | **Effort:** XL | **Dependencies:** Steps 10A-10G (parallel where possible)

- Build the React SPA with all pages and components
- Integrate with backend APIs via TanStack Query
- Implement WebSocket client for real-time updates
- Apply professional UI with shadcn/ui and Tailwind

**Inputs:**
- `Component_Builder_Prompts/` (frontend components)
- `system_build_guide.md` Section 2.2.1, 6.1.1
- `Layers_Guide/Client_Layer_Guide.md`

**Outputs:**
- Complete React SPA
- All page routes and layouts
- API integration layer
- WebSocket client
- Responsive design

**Build Guide Reference:** Section 2.2.1 (Frontend Layer), Section 6.1.1 (Frontend Tech)

**Pages to Implement:**
1. **Auth Pages**
   - Login, Register, Forgot Password, Reset Password
   - OAuth buttons (Google, GitHub)
   - Email verification

2. **Dashboard**
   - Project list with status indicators
   - Quick stats (researches, tier info)
   - Activity feed

3. **Research Workspace**
   - Idea submission form
   - Progress view with stage indicators
   - Report viewer with PDF preview
   - Comments panel
   - Chat assistant panel

4. **Settings**
   - Profile settings
   - Team management
   - Billing/subscription
   - Notification preferences

5. **Admin Panel** (if admin user)
   - User management
   - System health
   - Job queue status

**Component Library:**
- Form components with React Hook Form + Zod
- Data tables with pagination
- Modal dialogs
- Toast notifications
- Loading skeletons
- Charts (Recharts) for scores

**Testing Requirements:**
- [ ] Component unit tests with Vitest
- [ ] Integration tests for key flows
- [ ] Accessibility testing
- [ ] Mobile responsiveness testing

<details>
<summary>How to automate this step with an LLM</summary>

- System prompt:
```text
You are a Senior Frontend Engineer building a React SPA.
Use:
- React 18 with TypeScript
- Vite for bundling
- Tailwind CSS + shadcn/ui for styling
- React Router v6 for routing
- TanStack Query for data fetching
- Zustand for global state
- Socket.io-client for WebSocket
- React Hook Form + Zod for forms
- react-pdf for PDF preview
- Recharts for charts

Follow the component structure from Section 11.1.2.
Implement all pages from Section 2.2.1.
Mobile-first responsive design.
```

</details>

**Verification Checklist:**
- [ ] All pages render without errors
- [ ] API calls succeed with auth
- [ ] WebSocket connects and receives events
- [ ] Forms validate correctly
- [ ] PDF viewer displays reports
- [ ] Charts render scores correctly
- [ ] Mobile layout works
- [ ] Dark mode support (if implemented)

**Status:**
- [ ] To-Do
- [ ] In Progress
- [ ] Done

---

## Phase 4: Integration & Testing

*Verify all implementations and ensure system-wide quality.*

---

### Step 11. Verify each implementation and its integration readiness

**Priority:** P1 (MVP Required) | **Effort:** M | **Dependencies:** Steps 10A-10H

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

### Step 12. Integrate components through defined interfaces

**Priority:** P1 (MVP Required) | **Effort:** M | **Dependencies:** Step 11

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

### Step 13. Test the whole system for correctness, integration, and performance

**Priority:** P1 (MVP Required) | **Effort:** L | **Dependencies:** Step 12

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

## Phase 5: Deployment

*Deploy to staging and then production.*

---

### Step 14. Deploy to staging environment

**Priority:** P1 (MVP Required) | **Effort:** M | **Dependencies:** Step 13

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

### Step 15. Deploy to production

**Priority:** P1 (MVP Required) | **Effort:** L | **Dependencies:** Step 14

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
- [ ] `retention:cleanup` - Data retention enforcement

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

*This roadmap serves as the project manager for AI-assisted development of the ResearchX platform. Follow the phases and steps in order, verifying completion before proceeding.*
