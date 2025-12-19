# AI-Assisted Build Strategy

## Quick Reference for Vibe Coding

### 1. Component Selection Workflow

When building a component, use this order:

1. **Read the Component Builder Prompt** (`Component_Builder_Prompts/<Component>_builder_prompt.PX.md`)
2. **Check dependencies** - Are all dependencies built? (See `components_of_researchx.md` dependency graph)
3. **Open relevant sections** of `system_build_guide.md`:
   - Section 7.1 (API specs) for endpoints
   - Section 8.1.1 (DB schema) for tables
   - Section 5 (Data flows) for integration patterns
4. **Build with AI** using the prompt file
5. **Verify integration** - Test against contracts

### 2. AI Prompt Template for Component Building

```
I'm building: <Component Name>

Reference files:
- Component prompt: docs/Component_Builder_Prompts/<Component>_builder_prompt.PX.md
- Build guide: docs/system_build_guide.md (Sections: <list relevant sections>)
- Dependencies: <list dependencies>

Current project structure:
<show relevant directory structure>

Please implement this component following:
1. The exact interfaces in the component prompt
2. The patterns from similar components (if any exist)
3. NestJS/Prisma conventions from existing code
4. All acceptance criteria from the prompt

Start with:
- [ ] Database migrations (if needed)
- [ ] Core service/controller
- [ ] DTOs and validation
- [ ] Unit tests
- [ ] Integration tests
```

### 3. Parallelization Strategy

**Can build in parallel (no dependencies):**
- All Expert AI Agents (once framework exists)
- Frontend pages (if API contracts are clear)
- Monitoring vs Billing (independent)

**Must build sequentially:**
- Foundation → Auth → Research → Reports
- Database Schema → Everything else

### 4. Testing Strategy Per Component

**Before moving to next component:**
- [ ] Unit tests pass (80%+ coverage)
- [ ] Integration test with dependencies passes
- [ ] Manual smoke test (if applicable)
- [ ] Code review checklist from component prompt

### 5. Common Patterns (Copy-Paste Ready)

**NestJS Service Pattern:**
```typescript
// Standard service structure
@Injectable()
export class ComponentService {
  constructor(
    private prisma: PrismaService,
    private queueService: QueueService,
  ) {}

  async method(): Promise<Result> {
    // Implementation
  }
}
```

**BullMQ Processor Pattern:**
```typescript
@Processor('queue:name')
export class ComponentProcessor {
  @Process()
  async handle(job: Job<Payload>) {
    // Implementation
  }
}
```

**Error Handling Pattern:**
```typescript
try {
  // Operation
} catch (error) {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    // Handle DB errors
  }
  throw new HttpException('Message', HttpStatus.CODE);
}
```

### 6. Integration Testing Template

For each component, test:
- [ ] Happy path
- [ ] Validation errors
- [ ] Dependency failures (mock dependencies)
- [ ] Rate limiting (if applicable)
- [ ] Authorization (if applicable)

### 7. When to Ask for Help

Ask AI for clarification when:
- Component prompt is ambiguous
- Integration contract unclear
- Error handling pattern uncertain
- Performance target seems unrealistic

### 8. Build Order (Critical Path)

**Week 1-2: Foundation**
1. Database Schema (Prisma)
2. Redis + BullMQ
3. S3 Service
4. Health Checks
5. LLM Adapter

**Week 2-3: Auth**
1. User Registration
2. Login + JWT
3. OAuth
4. RBAC Middleware

**Week 3-6: Core Research**
1. Research Submission
2. Project Manager AI
3. Expert AI Framework
4. Expert Agents (parallel)
5. Integration AI
6. Progress WebSocket

**Week 6-7: Reports**
1. Template Engine
2. PDF Worker
3. Version Control
4. Download Handler

**Week 7+: Everything else**

### 9. Quality Gates

Before marking component "Done":
- [ ] All acceptance criteria met
- [ ] No linter errors
- [ ] TypeScript strict mode passes
- [ ] Integration tests pass
- [ ] Performance targets met (if measurable)
- [ ] Security checklist passed (if applicable)

### 10. Common Pitfalls to Avoid

1. **Don't skip integration tests** - Components work in isolation but fail together
2. **Don't hardcode values** - Use config/env vars
3. **Don't ignore error handling** - AI often skips edge cases
4. **Don't duplicate logic** - Check if shared service exists
5. **Don't skip validation** - Always validate inputs

---

**Pro Tip:** When stuck, ask AI: "What would break if I change X in component Y?" This reveals hidden dependencies.

