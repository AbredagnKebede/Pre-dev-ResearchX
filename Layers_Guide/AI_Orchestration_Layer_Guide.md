# ResearchX AI Orchestration Layer Guide

**Purpose:** Coordinates 10+ specialized AI agents to generate comprehensive research reports through hierarchical orchestration

---

## What is the AI Orchestration Layer?

The AI Orchestration Layer is the **intelligence core** of ResearchX, containing:
1. **Project Manager AI** - Decomposes ideas into research tasks
2. **10+ Expert AI Agents** - Execute domain-specific research
3. **Integration AI** - Synthesizes results into coherent reports

This layer transforms raw business ideas into structured, multi-dimensional research reports.

**Key Characteristics:**
- Hierarchical multi-agent architecture
- Domain-specialized agents
- Parallel execution for efficiency
- Structured output (JSON + Markdown)

---

## Architecture Position

```
Application Service Layer
        ↓
AI Orchestration Layer ← YOU ARE HERE
        ↓
External AI Services (OpenAI, Anthropic, Perplexity)
        ↓
Data Layer (stores results)
```

---

## Core Components

### 1. **Project Manager AI (Orchestrator)**

**Purpose:** Master coordinator that decomposes ideas into specialized research tasks

**Responsibilities:**
- Analyze idea complexity and scope
- Decompose into specialized sub-tasks
- Assign tasks to Expert AI Agents
- Define success criteria for each task
- Coordinate execution sequence (parallel vs. sequential)

**Model:** GPT-4 Turbo or Claude 3 Opus (with function calling)

**Input:**
```json
{
  "idea": {
    "title": "AI-Powered Personal Stylist App",
    "description": "An app that uses AI to provide personalized fashion recommendations...",
    "industry": "SaaS",
    "target_locations": ["USA", "UK"],
    "budget_range": "50000-100000",
    "timeline_goal": "6_months"
  },
  "user_context": {
    "tier": "premium",
    "preferences": {...}
  }
}
```

**Output:**
```json
{
  "tasks": [
    {
      "task_id": "ST-001",
      "task_name": "Competitive Landscape Analysis",
      "assigned_agent": "market_intelligence_ai",
      "priority": "high",
      "dependencies": [],
      "estimated_duration_ms": 45000,
      "success_criteria": [
        "Identify 5+ direct competitors",
        "Complete SWOT analysis",
        "Identify market gap"
      ]
    },
    {
      "task_id": "ST-002",
      "task_name": "Target Audience Profiling",
      "assigned_agent": "consumer_psychology_ai",
      "priority": "high",
      "dependencies": [],
      "estimated_duration_ms": 40000
    }
  ],
  "execution_plan": {
    "parallel_groups": [
      ["ST-001", "ST-002", "ST-003"],
      ["ST-004", "ST-005"]
    ],
    "total_estimated_time_ms": 180000
  }
}
```

**Process Flow:**
1. **Idea Analysis** - Understand complexity, scope, industry, target market
2. **Task Decomposition** - Generate 5-10 specialized sub-tasks
3. **Agent Assignment** - Match tasks to appropriate Expert AI Agents
4. **Success Criteria Definition** - Define deliverables and quality metrics
5. **Dependency Mapping** - Identify which tasks can run in parallel

---

### 2. **Expert AI Agent Pool**

**Architecture:** 10+ domain-specialized AI agents, each expert in a specific research area

---

#### **Agent 1: Market Intelligence AI**

**Domain:** Market analysis, competitive landscape, industry trends

**Model:** GPT-4 with web search capabilities (Perplexity API)

**Knowledge Sources:**
- Crunchbase (competitor funding, market data)
- Industry reports (Gartner, Forrester)
- News articles and press releases
- Market research databases

**Output:**
- Competitive analysis (5-10 key competitors)
- Market sizing (TAM, SAM, SOM)
- SWOT analysis
- Market trends and opportunities
- Competitive positioning matrix

**Example Task:**
```json
{
  "task": "Analyze the competitive landscape for AI fashion apps",
  "deliverables": {
    "competitors": ["list of 5-10 competitors with details"],
    "market_size": "TAM/SAM/SOM estimates",
    "swot": "SWOT analysis",
    "positioning": "Market gap analysis"
  }
}
```

---

#### **Agent 2: Consumer Psychology AI**

**Domain:** Target audience behavior, pain points, psychographics

**Model:** GPT-4 with behavioral economics knowledge

**Knowledge Sources:**
- Academic papers (psychology, consumer behavior)
- Consumer research studies
- Social media sentiment analysis
- User behavior data

**Output:**
- Target audience personas (3-5 profiles)
- Pain point analysis
- Psychographic segmentation
- Behavioral triggers
- Customer journey mapping

---

#### **Agent 3: Engineering AI**

**Domain:** Technical feasibility, tech stack, development planning

**Model:** GPT-4 with technical knowledge base

**Knowledge Sources:**
- Technical documentation
- Stack Overflow
- GitHub repositories
- Developer forums

**Output:**
- Tech stack recommendations
- System architecture suggestions
- Development timeline (milestones)
- Resource requirements (team size, skills)
- Technical challenges and solutions

---

#### **Agent 4: Legal/Policy AI**

**Domain:** Regulatory compliance, legal requirements, policy analysis

**Model:** GPT-4 with legal knowledge base

**Knowledge Sources:**
- Government databases
- Legal documents and case law
- Compliance guides
- Industry regulations

**Output:**
- Regulatory requirements (GDPR, CCPA, etc.)
- Licensing needs
- Compliance checklist
- Legal risk assessment
- Data protection requirements

---

#### **Agent 5: Finance AI**

**Domain:** Financial modeling, funding, revenue projections

**Model:** GPT-4 with financial modeling capabilities

**Knowledge Sources:**
- Industry benchmarks
- Funding databases (Crunchbase, PitchBook)
- Financial reports
- SaaS metrics databases

**Output:**
- Startup cost breakdown
- Revenue projections (3-year forecast)
- Unit economics (CAC, LTV, etc.)
- Funding options (bootstrapping, VC, etc.)
- Break-even analysis

---

#### **Agent 6: Marketing AI**

**Domain:** Go-to-market strategy, growth tactics, channels

**Model:** GPT-4 with marketing expertise

**Knowledge Sources:**
- Marketing case studies
- Growth hacking resources
- Channel performance data
- Campaign benchmarks

**Output:**
- Go-to-market strategy
- Channel recommendations (paid, organic, etc.)
- Messaging and positioning
- Growth tactics and experiments
- Marketing budget allocation

---

#### **Agent 7: Risk Analysis AI**

**Domain:** Risk identification, mitigation strategies, failure analysis

**Model:** GPT-4 with risk assessment framework

**Knowledge Sources:**
- Industry risk databases
- Failure case studies
- Risk management frameworks
- Historical data

**Output:**
- Risk identification (10-15 risks)
- Risk probability and impact matrix
- Mitigation strategies
- Contingency plans
- Early warning indicators

---

#### **Agent 8: OSINT AI (Premium+)**

**Domain:** Open-Source Intelligence, patent analysis, competitive intelligence

**Model:** GPT-4 with OSINT capabilities

**Knowledge Sources:**
- Patent databases (USPTO, EPO, WIPO)
- Government grant databases
- Job boards (competitor hiring signals)
- Social media (founder activity, company updates)

**Output:**
- Patent landscape analysis
- Funding opportunities (grants, competitions)
- Competitor hiring signals
- Technology trends
- Intellectual property considerations

---

#### **Agent 9: Integration AI (Synthesizer)**

**Purpose:** Ensure coherence and professional formatting of final report

**Model:** GPT-4 Turbo or Claude 3 Opus

**Input:** Complete PRP (Pre-Production Research PDF) with all sections from Expert Agents

**Responsibilities:**
1. **Holistic Reading** - Analyze entire document for coherence
2. **Gap Identification** - Find missing connections or contradictions
3. **Cross-Reference Generation** - Add section references (e.g., "See Section 6")
4. **Executive Summary Generation** - Synthesize key findings
5. **Next Steps Generation** - Create actionable action plan
6. **Formatting** - Apply professional styling, add charts/graphs

**Critical Rule:** Integration AI **does not alter factual content** from Expert Agents—only improves connectivity and presentation.

**Output:** Master Research PDF (MRP) with:
- Executive Summary
- All research sections with cross-references
- Visualizations and charts
- Citations and bibliography
- Next Steps action plan

---

### Agent Execution Pattern

**Execution Model:**
```
1. Each agent receives isolated sub-task context
   ↓
2. Executes domain-specific research independently
   ↓
3. Returns structured report (JSON + Markdown)
   ↓
4. Results stored in database (research_tasks table)
   ↓
5. Integration AI synthesizes all results
```

**Parallel Execution:**
- Agents run in parallel when possible (no dependencies)
- Example: Market Intelligence + Consumer Psychology + Engineering can run simultaneously
- Reduces total research time from hours to minutes

**Agent Isolation:**
- Each agent has no knowledge of other agents' outputs
- Ensures independent analysis
- Prevents bias and groupthink

---

## Technology Stack

| Component | Technology | Justification |
|-----------|------------|---------------|
| **Primary LLM** | **OpenAI GPT-4 Turbo** | Best reasoning, JSON mode, function calling |
| **Secondary LLM** | **Anthropic Claude 3 Opus** | Fallback, longer context (200K tokens) |
| **Web Search** | **Perplexity API** | AI-powered search with citations |
| **Embeddings** | **OpenAI text-embedding-3-small** | For RAG in Chat Assistant |
| **Orchestration** | **LangChain** | Agent management, prompt templates |
| **Token Tracking** | **Helicone** | LLM observability, cost tracking |

**Why GPT-4 Turbo?**
- Best reasoning capabilities
- JSON mode (structured outputs)
- Function calling (agent coordination)
- 128K token context window

**Why Claude 3 Opus as fallback?**
- Longer context (200K tokens)
- Excellent analytical capabilities
- Rate limit fallback option

---

## Inter-Layer Communication

### 1. **Application Service Layer → AI Orchestration Layer**

**Direction:** Research Orchestrator Service → Project Manager AI

**Protocol:** HTTP REST API (internal)

**Request:**
```typescript
POST /ai/project-manager/decompose
{
  "research_id": "res_abc123",
  "idea": {...},
  "user_context": {...}
}
```

**Response:**
```json
{
  "tasks": [...],
  "execution_plan": {...},
  "estimated_time_ms": 180000
}
```

---

### 2. **AI Orchestration Layer → External AI Services**

**Direction:** Agents → OpenAI/Anthropic/Perplexity

**Protocol:** HTTPS (API calls)

**Example: Market Intelligence AI calls Perplexity:**
```typescript
POST https://api.perplexity.ai/chat/completions
{
  "model": "pplx-70b-online",
  "messages": [
    {
      "role": "system",
      "content": "You are a market intelligence expert..."
    },
    {
      "role": "user",
      "content": "Analyze the competitive landscape for AI fashion apps"
    }
  ]
}
```

**Response:**
```json
{
  "choices": [
    {
      "message": {
        "content": "Based on current market data...",
        "citations": [...]
      }
    }
  ]
}
```

---

### 3. **AI Orchestration Layer → Data Layer**

**Direction:** Agents → Database (via Application Service)

**Storage:**
- Task results → PostgreSQL (`research_tasks` table)
- Intermediate data → Redis (cache)
- Final report → S3 (PDF storage)

**Example:**
```typescript
// Store agent result
await prisma.research_tasks.update({
  where: { id: taskId },
  data: {
    status: 'completed',
    result_data: agentOutput.data,
    markdown_report: agentOutput.markdown,
    execution_time_ms: duration
  }
});
```

---

## Complete Research Generation Workflow

```
1. User submits idea
   ↓
2. Research Orchestrator → Project Manager AI
   "Decompose this idea into research tasks"
   ↓
3. Project Manager AI analyzes and returns task list
   {
     "tasks": [
       {task_id: "ST-001", agent: "market_intelligence_ai"},
       {task_id: "ST-002", agent: "consumer_psychology_ai"},
       ...
     ]
   }
   ↓
4. Research Orchestrator creates database records
   - research_tasks table (one row per task)
   ↓
5. Workers pick up tasks from queue
   ↓
6. For each task in parallel:
   ├─ Worker calls assigned Expert AI Agent
   ├─ Agent queries external APIs (Perplexity, OpenAI, etc.)
   ├─ Agent processes and structures results
   ├─ Worker saves results to database
   └─ Worker updates task status: "completed"
   ↓
7. All Expert Agent tasks complete
   ↓
8. Research Orchestrator → Integration AI
   "Synthesize all sections into coherent report"
   Input: All agent outputs (PRP)
   ↓
9. Integration AI:
   - Reads all sections
   - Identifies gaps
   - Adds cross-references
   - Generates Executive Summary
   - Creates Action Plan
   ↓
10. Integration AI returns synthesized content
   ↓
11. Report Generator creates PDF (MRP)
    ↓
12. Upload to S3
    ↓
13. Update research status: "completed"
    ↓
14. Notify user
```

---

## Prompt Engineering

### Project Manager AI Prompt

```typescript
const projectManagerPrompt = `
You are an expert research project manager. Analyze the business idea and decompose it into specialized research tasks.

Business Idea:
${idea.title}
${idea.description}

Industry: ${idea.industry}
Locations: ${idea.target_locations.join(', ')}
Budget: ${idea.budget_range}
Timeline: ${idea.timeline_goal}

Your task:
1. Analyze the complexity and scope
2. Generate 5-10 specialized research sub-tasks
3. Assign each task to the appropriate AI agent:
   - market_intelligence_ai: Market analysis, competitors
   - consumer_psychology_ai: Target audience, behavior
   - engineering_ai: Technical feasibility, tech stack
   - legal_policy_ai: Regulations, compliance
   - finance_ai: Financial modeling, funding
   - marketing_ai: Go-to-market, growth
   - risk_analysis_ai: Risks, mitigation
   - osint_ai: Patents, grants, competitive intelligence

4. Define success criteria for each task
5. Identify dependencies (which tasks can run in parallel)

Return JSON format:
{
  "tasks": [
    {
      "task_id": "ST-001",
      "task_name": "string",
      "assigned_agent": "string",
      "priority": "high|medium|low",
      "dependencies": ["task_id"],
      "success_criteria": ["string"],
      "estimated_duration_ms": number
    }
  ]
}
`;
```

---

### Expert Agent Prompt Template

```typescript
const expertAgentPrompt = (agent: string, task: Task) => `
You are a ${getAgentExpertise(agent)} expert. Conduct deep research on the following task.

Task: ${task.task_name}
Context: ${task.context}

Requirements:
1. Conduct thorough research using available sources
2. Provide evidence-based analysis
3. Include specific data, statistics, and examples
4. Cite all sources with URLs
5. Structure output as JSON + Markdown

JSON Output Format:
{
  "summary": "High-level summary",
  "key_findings": ["finding 1", "finding 2", ...],
  "detailed_analysis": {...},
  "sources": [
    {"title": "...", "url": "...", "accessed_at": "..."}
  ]
}

Markdown Report Format:
# ${task.task_name}

## Summary
[Executive summary]

## Detailed Analysis
[In-depth analysis with subsections]

## Key Findings
[Bullet points of main insights]

## Sources
[List of citations]
`;
```

---

### Integration AI Prompt

```typescript
const integrationPrompt = `
You are a master research synthesizer. Review all research sections and create a coherent, professional report.

Input Sections:
${allSections.map(s => `## ${s.title}\n${s.content}`).join('\n\n')}

Your task:
1. Read all sections holistically
2. Identify gaps or contradictions
3. Add cross-references between sections (e.g., "See Section 6 for financial details")
4. Generate Executive Summary (2-3 pages)
5. Generate Next Steps / Action Plan
6. Ensure consistent terminology throughout
7. Add visualizations suggestions (charts, tables)

Critical rules:
- DO NOT alter factual content from Expert Agents
- ONLY improve connectivity and presentation
- Preserve all citations and sources
- Maintain professional tone

Output format:
{
  "executive_summary": "Markdown content",
  "cross_references": [
    {"from_section": "...", "to_section": "...", "insert_at": "..."}
  ],
  "action_plan": "Markdown content",
  "visualization_suggestions": [...]
}
`;
```

---

## Error Handling & Fallbacks

### Agent Failure Handling

```typescript
async function executeAgent(agent: string, task: Task): Promise<AgentResult> {
  try {
    // Primary: OpenAI GPT-4
    return await callOpenAI(agent, task);
  } catch (error) {
    if (error.code === 'rate_limit_exceeded') {
      // Fallback 1: Anthropic Claude
      return await callClaude(agent, task);
    } else if (error.code === 'model_not_found') {
      return awail callGemini(agent, task);
    }else if (error.code === 'timeout') {
      // Fallback 2: Retry with exponential backoff
      return await retryWithBackoff(() => callOpenAI(agent, task));
    } else {
      // Log error and return partial result
      logError(error);
      return generatePartialResult(task);
    }
  }
}
```

### Partial Completion

If some agents fail, the system can still deliver a partial report:
- Mark failed sections clearly
- Include warning in Executive Summary
- Offer refinement option to re-run failed agents

---

## Quality Assurance

### Output Validation

**Each agent output is validated:**
1. **Structure Check** - Validates JSON schema
2. **Content Check** - Minimum word count (e.g., 500 words)
3. **Citation Check** - At least 3 sources
4. **Quality Score** - Internal scoring (1-10)

```typescript
function validateAgentOutput(output: AgentOutput): ValidationResult {
  const checks = {
    hasValidJSON: validateJSON(output.data),
    meetsWordCount: output.markdown.split(' ').length >= 500,
    hasCitations: output.sources.length >= 3,
    hasKeyFindings: output.data.key_findings?.length >= 3
  };
  
  return {
    valid: Object.values(checks).every(v => v === true),
    checks
  };
}
```

---

## Performance Metrics

| Metric | Target | Measurement |
|--------|--------|-------------|
| **Total Research Time** | < 10 minutes | End-to-end |
| **Agent Response Time** | < 60 seconds | Per agent |
| **Integration Time** | < 2 minutes | Integration AI |
| **Token Usage** | < 500K tokens | Per research |
| **Success Rate** | > 95% | Completed without errors |

---

## Cost Optimization

### Token Management

**Strategies:**
1. **Context Optimization** - Only include necessary context in prompts
2. **Response Caching** - Cache common queries (Redis)
3. **Model Selection** - Use GPT-3.5 for simple tasks, GPT-4 for complex
4. **Batch Processing** - Combine multiple small requests

**Estimated Costs:**
- GPT-4 Turbo: $0.01/1K input tokens, $0.03/1K output tokens
- Average research: ~300K tokens total
- Cost per research: ~$5-10

---

## Summary

**AI Orchestration Layer:**
- ✅ Hierarchical multi-agent architecture
- ✅ Project Manager AI decomposes ideas into tasks
- ✅ 10+ domain-specialized Expert AI Agents
- ✅ Integration AI synthesizes into coherent report
- ✅ Parallel execution for efficiency
- ✅ Structured outputs (JSON + Markdown)
- ✅ Fallback mechanisms for reliability

**Key Technologies:**
- OpenAI GPT-4 Turbo (primary)
- Anthropic Claude 3 Opus (fallback)
- Perplexity API (web search)
- LangChain (orchestration)

**Communication:**
- Application Services → AI Layer (task assignment)
- AI Layer → External AI Services (LLM API calls)
- AI Layer → Data Layer (result storage)

---

*This layer is the intelligence core that transforms raw ideas into comprehensive, multi-dimensional research reports.*

