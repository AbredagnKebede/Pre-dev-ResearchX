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
1. Login Page
   - Email/password form
   - Call POST /api/v1/auth/login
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

### Build Order (Critical Path First)

#### 3.1: Real Authentication (Week 3)

**Add to skeleton:**
- OAuth (Google, GitHub)
- Password reset flow
- Email verification
- Refresh token family tracking

**Use:** Templates + `system_build_guide.md` Section 3.2.1

---

#### 3.2: Real AI Orchestration (Week 4-5)

**Replace mocks with real implementations:**
- Project Manager AI (real LLM calls)
- Expert AI Agent Framework
- 2-3 Expert Agents (Market Intelligence, Finance, Engineering)
- Integration AI (real synthesis)

**Use:** Expert AI Agent Template + `system_build_guide.md` Section 3.1

**AI Prompt for Complex Components:**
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

Use LLM Adapter Service with OpenAI GPT-4.
Return structured task list matching research_tasks schema.
```

---

#### 3.3: Remaining Expert Agents (Week 6)

**Add remaining agents:**
- Consumer Psychology AI
- Legal/Policy AI
- Marketing AI
- Risk Analysis AI
- OSINT AI (Premium+)

**Use:** Expert AI Agent Template (copy-paste, customize domain)

---

#### 3.4: Collaboration Features (Week 7)

**Add:**
- Team invites
- Comments system
- Activity feed
- WebSocket real-time updates

**Use:** Templates + `system_build_guide.md` Section 3.4

---

#### 3.5: Billing & Subscriptions (Week 8)

**Add:**
- Stripe integration
- Tier enforcement
- Usage limits
- Webhook handling

**Use:** Templates + `system_build_guide.md` Section 3.2.3

---

#### 3.6: Chat (RAG) & Monitoring (Week 9)

**Add:**
- Pinecone integration
- Embedding generation
- RAG chat endpoint
- Monitoring workers
- Alert system

**Use:** Templates + `system_build_guide.md` Section 4.1.8, 4.1.12

---

#### 3.7: Frontend Polish (Week 10+)

**Add:**
- shadcn/ui components
- Better UX
- Charts and visualizations
- Mobile responsiveness

**Use:** Frontend Page Template + `system_build_guide.md` Section 6.1.1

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
- Project Manager AI (complex orchestration)
- Expert AI Agent Framework (complex base class)
- Integration AI Service (complex synthesis)
- LLM Adapter Service (complex fallback logic)
- PDF Generation Worker (complex Puppeteer setup)

**Use templates for everything else:**
- CRUD services
- REST controllers
- Simple workers
- Frontend pages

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

---

## Key Principles

1. **Working code > Perfect documentation**
2. **Templates > Individual prompts** (for 80% of components)
3. **Incremental > Big bang**
4. **Test integration early**
5. **Fix architecture issues immediately**
6. **Learn from each component**

---

**Remember:** The best code is code that works. Build incrementally, test continuously, iterate based on learnings.

