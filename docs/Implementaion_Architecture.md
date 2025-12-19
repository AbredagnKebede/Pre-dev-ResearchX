# ResearchX Implementation Roadmap

*This document is the project management guide for building the ResearchX system, from initial concept to production deployment. It is designed for AI-assisted solo development using tools like Cursor.*

---

## Quick Reference

### Project Status Dashboard

| Phase | Status | Progress |
|-------|--------|----------|
| Phase 0: Planning & Documentation | Completed | 5/5 steps |
| Phase 1: Development Environment | Not Started | 0/1 steps |
| Phase 2: Component Architecture | Not Started | 0/3 steps |
| Phase 3: MVP Implementation | Not Started | 0/8 sub-phases |
| Phase 4: Integration & Testing | Not Started | 0/3 steps |
| Phase 5: Deployment | Not Started | 0/2 steps |

**Current Phase:** Phase 1 - Development Environment Setup  
**Next Action:** Step 6 - Set up project structure and local infrastructure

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

## Phase 2: Component Architecture

*Define and document the components before implementation.*

---

### Step 7. Define the system components in `components_of_researchx.md`

**Priority:** P0 (Critical Path) | **Effort:** M | **Dependencies:** Step 6

- List integration-ready components that can be developed and tested independently.
- For each component, clarify purpose, APIs/contracts, inputs/outputs, and dependencies.
- Reference the Feature Inventory in `system_build_guide.md` Section 4.0.

**Inputs:**
- `system_build_guide.md` (especially Section 4.0 Feature Inventory)
- `Layers_Guide/`

**Output:**
- `components_of_researchx.md`

**Build Guide Reference:** Section 4.0 (Feature Inventory), Section 3 (Core Components & Modules)

<details>
<summary>How to automate this step with an LLM</summary>

- System prompt:
```text
You are a Systems Decomposition expert. From the build guide, list integration-ready components organized by feature group.

For each component provide:
- Name
- Purpose (1-2 sentences)
- Layer (Frontend/Backend/Worker/Shared)
- Inputs/Outputs
- API Routes (from Section 7.1)
- Database Tables (from Section 8.1)
- Job Queues (if applicable)
- Dependencies (other components that must be built first)
- MVP or Later phase
- Priority (P0/P1/P2)

Organize components into these groups:
1. Auth & Identity
2. Research Orchestration
3. Reports & Versioning
4. Collaboration
5. Chat (RAG)
6. Monitoring & Alerts
7. Billing & Subscriptions
8. Admin & Ops
9. Frontend Pages/Components

Use the Feature Inventory (Section 4.0) as the canonical list. Return a concise Markdown table per group plus dependency notes.
```
- User prompt template:
```text
Input system_build_guide.md:
<paste contents, especially Section 4.0 Feature Inventory and Section 7 API Specifications>
```
- Table template per group:
```text
### Group Name

| Component | Purpose | Layer | API Routes | DB Tables | Queues | Dependencies | Phase | Priority |
|-----------|---------|-------|------------|-----------|--------|--------------|-------|----------|
```
- Deliverables:
  - Populated `components_of_researchx.md` with all MVP components
  - Dependency graph showing build order
- Review checklist:
  - Coverage of all PRD requirements
  - Loose coupling, clear contracts, explicit dependencies
  - MVP vs Later clearly marked
- Save:
  - Save to `components_of_researchx.md`

</details>

**Verification Checklist:**
- [x] All Feature Inventory items (Section 4.0) are covered
- [x] Dependencies are explicitly listed for each component
- [x] MVP vs Later phase is marked for each component
- [x] Build order is determinable from dependencies

**Status:**
- [ ] To-Do
- [ ] In Progress
- [x] Done

---

### Step 8. Write builder prompts for each component in `Component_Builder_Prompts/`

**Priority:** P0 (Critical Path) | **Effort:** L | **Dependencies:** Step 7

- Author precise, integration-ready prompts so any LLM can implement the component correctly.
- Create prompts in priority order (P0 first, then P1, then P2).

**Inputs:**
- `system_build_guide.md`
- `components_of_researchx.md`
- `Layers_Guide/`

**Output:**
- `Component_Builder_Prompts/<ComponentName>.md` for each component

**Build Guide Reference:** Section 3 (Core Components), Section 7 (API Specs), Section 8 (Data Design)

Each builder prompt must include:
- Objective and scope
- Tech stack and tools to be used
- File structure (where code should go)
- Interfaces and data contracts (inputs/outputs, schemas, error cases)
- Dependencies and required ordering
- Non-functional requirements (performance, reliability, security)
- Acceptance criteria (tests, done definition)
- Priority

<details>
<summary>How to automate this step with an LLM</summary>

- System prompt:
```text
You are a Lead Engineer creating builder prompts to implement components correctly and integration-ready.
Produce one prompt per component that includes:
1. Objective: What this component does
2. Scope: What's included and excluded
3. Tech Stack: Exact libraries and versions
4. File Structure: Where files should be created
5. Interfaces: API routes, request/response schemas, error codes
6. Integration Contracts: how this component integrates with other components
7. Data Models: Database schemas, TypeScript interfaces
8. Dependencies: Other components required first
9. NFRs: Performance targets, security requirements
10. Acceptance Criteria: Testable conditions for "done"
11. Priority: P0/P1/P2

Keep prompts executable and unambiguous. Include sample payloads and error cases.
```
- User prompt template:
```text
Component record from components_of_researchx.md:
<paste one component row/details>

Relevant excerpts from system_build_guide.md:
<paste API specs (Section 7), DB schemas (Section 8), relevant feature specs (Section 4)>

Relevant Layer Guide:
<paste from appropriate Layers_Guide file>
```
- Deliverables:
  - `Component_Builder_Prompts/<ComponentName_>_builder_prompt.<Priority>.md`
- Review checklist:
  - Includes concrete examples, constraints, and done definition
  - Aligns with interfaces and priorities
  - References exact line numbers or sections in build guide
- Save:
  - Save each prompt under `Component_Builder_Prompts/`folder

</details>

**Verification Checklist:**
- [ ] One prompt file exists for each component in `components_of_researchx.md`
- [ ] Each prompt includes all 10 required sections
- [ ] Prompts reference specific build guide sections
- [ ] Sample payloads match the build guide schemas exactly

**Status:**
- [ ] To-Do
- [ ] In Progress
- [ ] Done

---

### Step 9. Verify and validate all builder prompts

**Priority:** P1 (MVP Required) | **Effort:** M | **Dependencies:** Step 8

- Check for clarity, completeness, consistency with interfaces, and integration readiness.
- "Red team" each prompt to find ambiguities.

**Input:**
- `Component_Builder_Prompts/` contents

**Output:**
- Verification results and go/no-go decisions per component
- Revised prompts where needed

**Build Guide Reference:** Section 14.4 (Component Verification Checklist)

<details>
<summary>How to automate this step with an LLM</summary>

- System prompt:
```text
You are a Prompt QA Reviewer. For each builder prompt:
1. Check clarity: Are instructions unambiguous?
2. Check completeness: Are all interfaces and error cases covered?
3. Check consistency: Does it match the build guide schemas exactly?
4. Check testability: Can acceptance criteria be verified?
5. Red team: Try to misinterpret the prompt—what could go wrong?
6. Provide: go/no-go decision and revised prompt if needed

Focus on catching issues that would cause integration failures later.
```
- User prompt template:
```text
Input builder prompt:
<paste contents of Component_Builder_Prompts/<ComponentName>.md>

Related contracts from system_build_guide.md:
<paste relevant API/schema snippets>
```
- Deliverables:
  - Review notes per prompt
  - Revised prompts where issues found
  - Go/no-go checklist
- Review checklist:
  - Integration readiness confirmed
  - Unambiguous instructions
  - Acceptance criteria are testable
- Save:
  - Update files in `Component_Builder_Prompts/`

</details>

**Verification Checklist:**
- [ ] All prompts reviewed and marked go/no-go
- [ ] No "no-go" prompts remain unresolved
- [ ] Cross-component interface consistency verified

**Status:**
- [ ] To-Do
- [ ] In Progress
- [ ] Done

---

## Phase 3: MVP Implementation

*Implement components in dependency order across 8 sub-phases. Each sub-phase should be completed and tested before moving to the next.*

---

### Step 10A. Foundation & Infrastructure

**Priority:** P0 (Critical Path) | **Effort:** L | **Dependencies:** Steps 6-9

- Set up the database schema with Prisma
- Create core shared utilities and types
- Implement health/ready endpoints
- Configure base NestJS application

**Inputs:**
- `Component_Builder_Prompts/` (infrastructure components)
- `system_build_guide.md` Section 8.1 (Database Schema)

**Outputs:**
- Prisma schema with all tables from Section 8.1.1
- Initial database migration
- Shared TypeScript types/interfaces
- Health endpoints (`GET /api/v1/health`, `GET /api/v1/ready`)
- Base NestJS module structure

**Build Guide Reference:** Section 8.1 (Database Schema), Section 7.1.9 (Ops Endpoints), Section 6.1.2 (Backend Tech)

**What to Implement:**
1. **Database Schema** (Prisma)
   - All tables from Section 8.1.1: `users`, `subscriptions`, `research_projects`, `research_tasks`, `benchmark_scores`, `team_members`, `project_invites`, `comments`, `activity_log`, `monitoring_alerts`, `monitoring_configs`, `notifications`, `chat_messages`, `mrp_chunks`, `stripe_events`, `attachments`, `report_versions`, `refresh_tokens`, `email_verification_tokens`, `password_reset_tokens`, `oauth_accounts`
   - All indexes and constraints

2. **Shared Types**
   - API response envelope (`{ data, pagination }` or `{ error }`)
   - Common enums (status values, roles, tiers)
   - Zod schemas for validation

3. **Core NestJS Setup**
   - Exception filters
   - Request logging middleware
   - CORS configuration
   - Environment configuration module

**Testing Requirements:**
- [ ] Database migrations run successfully
- [ ] Health endpoint returns 200
- [ ] Ready endpoint checks DB connection

<details>
<summary>How to automate this step with an LLM</summary>

- System prompt:
```text
You are a Senior Backend Engineer. Implement the foundation layer:
1. Prisma schema matching Section 8.1.1 exactly
2. NestJS application bootstrap with proper module structure
3. Health/ready endpoints per Section 7.1.9
4. Shared types and validation schemas
5. Base configuration (env vars, CORS, logging)

Follow NestJS best practices. Use TypeScript strict mode. Include unit tests for utilities.
```

</details>

**Verification Checklist:**
- [ ] `npx prisma migrate dev` runs without errors
- [ ] `npx prisma db push` creates all tables
- [ ] All indexes created per schema
- [ ] Health endpoint responds with 200
- [ ] Ready endpoint checks database connectivity
- [ ] Environment variables documented in `.env.example`

**Status:**
- [ ] To-Do
- [ ] In Progress
- [ ] Done

---

### Step 10B. Authentication & Authorization

**Priority:** P0 (Critical Path) | **Effort:** L | **Dependencies:** Step 10A

- Implement user registration, login, logout
- JWT access tokens and refresh token rotation
- OAuth integration (Google, GitHub)
- RBAC middleware for project-level permissions

**Inputs:**
- `Component_Builder_Prompts/` (auth components)
- `system_build_guide.md` Section 3.2, 7.1.1, 9.1

**Outputs:**
- Auth module with all endpoints from FR-001, FR-002, FR-003
- JWT strategy with Passport.js
- Refresh token rotation with family tracking
- OAuth handlers for Google and GitHub
- RBAC guard for project access

**Build Guide Reference:** Section 3.2 (User Management), Section 7.1.1 (Auth Endpoints), Section 9.1 (Authentication & Authorization)

**API Endpoints to Implement:**
```
POST   /api/v1/auth/register
POST   /api/v1/auth/login
POST   /api/v1/auth/logout
POST   /api/v1/auth/refresh
POST   /api/v1/auth/oauth/{provider}
GET    /api/v1/auth/me
PUT    /api/v1/auth/password
POST   /api/v1/auth/forgot-password
POST   /api/v1/auth/reset-password
POST   /api/v1/auth/verify-email
POST   /api/v1/auth/resend-verification
DELETE /api/v1/users/me
```

**Testing Requirements:**
- [ ] Unit tests for password hashing (bcrypt)
- [ ] Unit tests for JWT generation/validation
- [ ] Integration tests for all auth endpoints
- [ ] Test refresh token rotation and family revocation

<details>
<summary>How to automate this step with an LLM</summary>

- System prompt:
```text
You are a Senior Backend Engineer implementing authentication.
Follow these requirements from the build guide:
- Password: bcrypt with cost factor 12, minimum 12 characters
- JWT: 1 hour access token, 30 day refresh token
- Refresh tokens: stored as hashes, rotated on use, family-based revocation
- OAuth: Google and GitHub support
- RBAC: owner, editor, viewer, commenter roles
- Rate limiting: 5 login attempts per 15 minutes

Use Passport.js with JWT strategy. Store refresh tokens in httpOnly cookies.
Implement all endpoints from Section 7.1.1.
```

</details>

**Verification Checklist:**
- [ ] User can register with email/password
- [ ] User can login and receive JWT
- [ ] Refresh token rotation works correctly
- [ ] OAuth login works for Google and GitHub
- [ ] Password reset flow complete
- [ ] Email verification flow complete
- [ ] RBAC middleware correctly checks permissions
- [ ] Rate limiting prevents brute force

**Status:**
- [ ] To-Do
- [ ] In Progress
- [ ] Done

---

### Step 10C. Research Orchestration Core

**Priority:** P0 (Critical Path) | **Effort:** XL | **Dependencies:** Step 10B

- Implement research submission and orchestration
- Build the Project Manager AI for task decomposition
- Create the Expert AI Agent framework
- Build the Integration AI (Synthesizer)
- Set up BullMQ job queues

**Inputs:**
- `Component_Builder_Prompts/` (research components)
- `system_build_guide.md` Section 3.1, 4.1, 5.1, 7.1.2

**Outputs:**
- Research submission endpoint and flow
- Project Manager AI service (task decomposition)
- Expert AI Agent pool (8+ agents)
- Integration AI service (synthesis)
- BullMQ queues: `research:submissions`, `research:tasks`, `research:synthesis`
- WebSocket progress updates

**Build Guide Reference:** Section 3.1 (Research Orchestration), Section 4.1 (Core Features), Section 5.1 (Research Generation Flow), Section 7.3 (Data Exchange Formats)

**API Endpoints to Implement:**
```
POST   /api/v1/research/submit
GET    /api/v1/research/{id}
GET    /api/v1/research/{id}/status
GET    /api/v1/research/list
DELETE /api/v1/research/{id}
```

**Job Queues to Implement:**
- `research:submissions` - New research project processing
- `research:tasks` - Individual agent task execution
- `research:synthesis` - Final synthesis step

**AI Agents to Implement:**
1. Market Intelligence AI
2. Consumer Psychology AI
3. Engineering AI
4. Legal/Policy AI
5. Finance AI
6. Marketing AI
7. Risk Analysis AI
8. OSINT AI (Premium+)

**Testing Requirements:**
- [ ] Unit tests for task decomposition logic
- [ ] Unit tests for each AI agent
- [ ] Integration test for full research flow
- [ ] Mock LLM responses for testing

<details>
<summary>How to automate this step with an LLM</summary>

- System prompt:
```text
You are a Senior AI Engineer implementing the research orchestration system.
Build:
1. Research submission handler (validates input, creates DB record, enqueues job)
2. Project Manager AI (decomposes idea into sub-tasks per Section 3.1.1)
3. Expert AI Agent base class and 8 specialized implementations
4. Integration AI (synthesizes results per Section 3.1.3)
5. BullMQ workers for all queues

Use the LLM adapter pattern from Section 6.1.3. Implement fallback from OpenAI to Anthropic.
Follow the data flow in Section 5.1 exactly.
```

</details>

**Verification Checklist:**
- [ ] Research submission creates project record
- [ ] Project Manager AI generates valid task list
- [ ] All 8 Expert AI Agents execute successfully
- [ ] Integration AI produces coherent output
- [ ] Status updates via WebSocket work
- [ ] Job retry and error handling work
- [ ] LLM fallback (OpenAI → Anthropic) works

**Status:**
- [ ] To-Do
- [ ] In Progress
- [ ] Done

---

### Step 10D. Report Generation

**Priority:** P0 (Critical Path) | **Effort:** L | **Dependencies:** Step 10C

- Build the template engine for MRP sections
- Implement PDF generation with Puppeteer
- Create version control for reports
- Set up S3 storage for artifacts

**Inputs:**
- `Component_Builder_Prompts/` (report components)
- `system_build_guide.md` Section 3.3, 4.1.6, 7.1.2

**Outputs:**
- Template engine with Handlebars
- PDF generation worker
- Report version tracking
- S3 upload/download handlers
- Export endpoints (PDF, DOCX, Markdown)

**Build Guide Reference:** Section 3.3 (Report Generation), Section 4.1.6 (Report Generation Feature), Section 8.1.4 (S3 Storage)

**API Endpoints to Implement:**
```
GET    /api/v1/research/{id}/download
POST   /api/v1/research/{id}/export
GET    /api/v1/research/{id}/versions
POST   /api/v1/research/{id}/rollback
POST   /api/v1/research/{id}/refine
```

**Job Queues to Implement:**
- `pdf:generation` - PDF rendering
- `exports:generation` - DOCX/MD exports
- `research:refinements` - Section refinements

**Testing Requirements:**
- [ ] Unit tests for template rendering
- [ ] Integration test for PDF generation
- [ ] Test S3 upload/download
- [ ] Test version rollback

<details>
<summary>How to automate this step with an LLM</summary>

- System prompt:
```text
You are a Senior Backend Engineer implementing report generation.
Build:
1. Handlebars template engine with MRP section templates
2. Puppeteer worker for HTML → PDF conversion
3. Version control with parent_version_id tracking
4. S3 integration for artifact storage
5. Export handlers for DOCX and Markdown

Target: PDF generation < 5 minutes (NFR from Section 10.1.1)
Follow the template structure from Section 3.3.1.
```

</details>

**Verification Checklist:**
- [ ] PDF generates with all MRP sections
- [ ] Professional styling applied
- [ ] Table of contents generated
- [ ] Version history tracked correctly
- [ ] Rollback restores previous version
- [ ] S3 presigned URLs work for download
- [ ] Export formats (DOCX, MD) work

**Status:**
- [ ] To-Do
- [ ] In Progress
- [ ] Done

---

### Step 10E. Collaboration Features

**Priority:** P1 (MVP Required) | **Effort:** L | **Dependencies:** Step 10B

- Implement team invites and role management
- Build comment system with threading
- Create activity feed
- Set up WebSocket for real-time updates

**Inputs:**
- `Component_Builder_Prompts/` (collaboration components)
- `system_build_guide.md` Section 3.4, 5.2, 7.1.3

**Outputs:**
- Team management endpoints
- Comment system with threads
- Activity logging
- WebSocket rooms per project
- Real-time comment sync

**Build Guide Reference:** Section 3.4 (Collaboration), Section 5.2 (Collaborative Editing Flow), Section 7.1.3 (Collaboration Endpoints)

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
