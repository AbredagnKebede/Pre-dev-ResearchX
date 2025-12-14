*This document is a concise implementation roadmap for building the ResearchX system, from initial concept to production deployment.*

### 1. Capture the idea in `Idea.md`
- High-level vision from stakeholders; no technical details.

Output:
- `Idea.md`

Status:
- [ ] To-Do
- [ ] In Progress
- [x] Done

### 2. Create `ResearchX_PRD.md` and `ResearchX_PDR.md` from the idea
- Translate the idea into requirements (PRD) and a high-level design/architecture (PDR).

Input:
- `Idea.md`

Output:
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
```
```text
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

Status:
- [ ] To-Do
- [ ] In Progress
- [X] Done

### 3. Produce `system_build_guide.md` as the development blueprint
- Define layers, responsibilities, technology choices, and how layers interact. After producing this file, verify if the file is clear, concise, and without any contradictions or any thing that blocks from moving to the next step of the system.

Inputs:
- `ResearchX_PRD.md`
- `ResearchX_PDR.md`

Output:
- `system_build_guide.md`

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
```
```text
<paste contents of `ResearchX_PRD.md` here>
```
```text
Input PDR:
```
```text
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

Status:
- [ ] To-Do
- [ ] In Progress
- [X] Done

### 4. Create `Layers_Guide/` with a guide for each system layer
- Document each layer's purpose, boundaries, interfaces, and tech stack.

Input:
- `system_build_guide.md`

Output:
- `Layers_Guide/*_Guide.md` files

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
```
```text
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

Status:
- [ ] To-Do
- [ ] In Progress
- [X] Done

### 5. Review `system_build_guide.md` for clarity, consistency, and blockers
- Resolve contradictions and ensure nothing blocks the next steps.

Input:
- `system_build_guide.md`

Output:
- Review notes and decisions

<details>
<summary>How to automate this step with an LLM</summary>

- System prompt:
```text
You are an Architecture Reviewer. Critique `system_build_guide.md`: identify contradictions, ambiguities, missing decisions, and risky assumptions. Propose concrete fixes and revised sections. Provide a prioritized list of blockers and suggested resolutions.
```
- User prompt template:
```text
Input system_build_guide.md:
```
```text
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

Status:
- [ ] To-Do
- [ ] In Progress
- [x] Done

### 6. Define the system components in `components_of_researchx.md`
- List integration-ready components that can be developed and tested independently.
- For each component, clarify purpose, APIs/contracts, inputs/outputs, and dependencies.

Inputs:
- `system_build_guide.md`
- `Layers_Guide/`

Output:
- `components_of_researchx.md`

<details>
<summary>How to automate this step with an LLM</summary>

- System prompt:
```text
You are a Systems Decomposition expert. From the build guide, list integration-ready components.
For each component provide: name, purpose, inputs, outputs, interfaces (API/message), data schemas (links/refs), dependencies, and an initial priority.
Return a concise Markdown table plus brief notes per component if needed.
```
- User prompt template:
```text
Input system_build_guide.md:
```
```text
<paste contents of `system_build_guide.md` here>
```
- Table starter:
```text
| Component | Purpose | Inputs | Outputs | Interfaces | Dependencies | Priority |
|---|---|---|---|---|---|---|
```
- Deliverables:
  - Populated `components_of_researchx.md`
- Review checklist:
  - Coverage of all PRD requirements
  - Loose coupling, clear contracts, explicit dependencies
- Save:
  - Save to `components_of_researchx.md`

</details>

Status:
- [ ] To-Do
- [ ] In Progress
- [ ] Done

### 7. Write builder prompts for each component in `Component_Builder_Prompts/`
- Author precise, integration-ready prompts so any LLM can implement the component correctly.

Inputs:
- `system_build_guide.md`
- `components_of_researchx.md`

Output: 
- A detailed builder prompt per component with a development priority (1 = build first, etc.)

Each builder prompt should include:
- Objective and scope
- Tech stack and tools to be used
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
Produce one prompt per component that includes: Objective, Tech stack and tools, Interfaces and data contracts (with sample payloads and error cases), Dependencies/order, Non-functional requirements, Acceptance criteria, and Priority. Keep prompts executable and unambiguous.
```
- User prompt template:
```text
Component record:
```
```text
<paste one component row/details from `components_of_researchx.md`>
```
```text
Relevant excerpts from system_build_guide.md and Layers_Guide (optional):
<paste short excerpts here>
```
- Deliverables:
  - `Component_Builder_Prompts/<ComponentName>.md`
- Review checklist:
  - Includes concrete examples, constraints, and done definition
  - Aligns with interfaces and priorities
- Save:
  - Save each prompt under `Component_Builder_Prompts/`

</details>

Status:
- [ ] To-Do
- [ ] In Progress
- [ ] Done

### 8. Verify and validate all builder prompts
- Check for clarity, completeness, consistency with interfaces, and integration readiness.

Input:
- `Component_Builder_Prompts/` contents 

Output:
- Verification results and go/no-go decisions per component

<details>
<summary>How to automate this step with an LLM</summary>

- System prompt:
```text
You are a Prompt QA Reviewer. For each builder prompt, check clarity, consistency with interfaces, coverage of error cases and NFRs, and testability. Try to "red team" the prompt (misinterpret it) and fix any issues. Provide go/no-go and a revised prompt if needed.
```
- User prompt template:
```text
Input builder prompt:
```
```text
<paste contents of Component_Builder_Prompts/<ComponentName>.md>
```
```text
Related contracts/interfaces (optional):
<paste relevant interface snippets>
```
- Deliverables:
  - Review notes + revised prompt (if applicable)
- Review checklist:
  - Integration readiness; unambiguous instructions; acceptance criteria are testable
- Save:
  - Update files in `Component_Builder_Prompts/`

</details>

Status:
- [ ] To-Do
- [ ] In Progress
- [ ] Done

### 9. Implement components in dependency and priority order
- Use the builder prompts to develop each component.

Inputs:
- `components_of_researchx.md`
- `Component_Builder_Prompts/`

Output:
- Implemented components with unit tests and usage notes

<details>
<summary>How to automate this step with an LLM</summary>

- System prompt:
```text
You are a Senior Engineer. From the builder prompt, produce a concise implementation plan and minimal code skeleton adhering to contracts. Include: file tree, key code snippets, configuration keys, and unit tests. Keep outputs focused and runnable.
```
- User prompt template:
```text
Builder prompt:
```
```text
<paste contents of Component_Builder_Prompts/<ComponentName>.md>
```
```text
Repository context (language, package manager, existing folders):
<paste brief context here>
```
- Deliverables:
  - Implementation plan, file list, key code, and unit tests
- Review checklist:
  - Matches contracts and acceptance criteria; testable
- Save:
  - Create/update files per plan and commit

</details>

Status:
- [ ] To-Do
- [ ] In Progress
- [ ] Done

### 10. Verify each implementation and its integration readiness
- Validate correctness against the prompt, interface contracts, and error handling expectations.

Inputs:
- Implemented components

Output:
- Verification results; issues resolved before proceeding

<details>
<summary>How to automate this step with an LLM</summary>

- System prompt:
```text
You are a Code Reviewer and QA. Validate the implementation against the builder prompt and interfaces. Identify defects, propose exact code fixes, and generate missing unit/integration tests (brief). Confirm acceptance criteria are met.
```
- User prompt template:
```text
Builder prompt:
```
```text
<paste Component_Builder_Prompts/<ComponentName>.md>
```
```text
Implementation excerpts (files/diffs):
<paste relevant code snippets>
```
- Deliverables:
  - Issue list with fixes; additional tests
- Review checklist:
  - Contracts honored; error handling and edge cases covered
- Save:
  - Apply fixes; rerun tests

</details>

Status:
- [ ] To-Do
- [ ] In Progress
- [ ] Done

### 11. Integrate components through defined interfaces and the client layer
- Compose services and connect to the interface/client layer following best practices.
- Test integration continuously at each step.

Input:
- Verified components

Output:
- Incrementally integrated system

<details>
<summary>How to automate this step with an LLM</summary>

- System prompt:
```text
You are an Integration Engineer. Define how verified components are wired through defined interfaces and the client layer. Specify configuration/env keys, glue code snippets, and integration tests. Propose a safe incremental rollout.
```
- User prompt template:
```text
Verified components & interfaces:
```
```text
<paste list of components and interface summaries>
```
- Deliverables:
  - Integration plan, glue code samples, integration test outline
- Review checklist:
  - Backward compatibility, idempotent setup, clear error propagation
- Save:
  - Implement glue code and tests; commit changes

</details>

Status:
- [ ] To-Do
- [ ] In Progress
- [ ] Done

### 12. Test the whole system for correctness, integration, and performance
- Run end-to-end, load/performance, and reliability tests; fix issues found.

Input:
- Fully integrated system

Output:
- System-wide test results and performance reports

<details>
<summary>How to automate this step with an LLM</summary>

- System prompt:
```text
You are a Test Lead. Produce a system test plan: E2E scenarios mapped to PRD, acceptance checklist, performance/load targets and scenarios, and resiliency/chaos tests. Provide lightweight script outlines (e.g., k6/JMeter) where helpful.
```
- User prompt template:
```text
Integrated system summary:
```
```text
<paste brief architecture and user flows>
```
```text
PRD (for mapping):
<paste key PRD sections>
```
- Deliverables:
  - Test plan and script outlines
- Review checklist:
  - Coverage of critical paths and SLOs; pass/fail criteria clear
- Save:
  - Commit under `tests/system` or `docs/tests`

</details>

Status:
- [ ] To-Do
- [ ] In Progress
- [ ] Done

### 13. Deploy to production
- Perform production-grade deployment (configuration, migrations, monitoring, rollback plan).

Input:
- Fully tested system

Output:
- Deployment results and operational handoff

<details>
<summary>How to automate this step with an LLM</summary>

- System prompt:
```text
You are a DevOps Engineer. Produce a production deployment plan: target architecture, configuration matrix, required migrations, health checks, monitoring/dashboards, rollback steps, and verification plan. Include a concise release checklist and runbook.
```
- User prompt template:
```text
Inputs:
- System build guide excerpts
- Integration notes
- Environment constraints (cloud, regions, secrets management)
```
- Deliverables:
  - Release checklist and Runbook (concise)
- Review checklist:
  - Security/secrets handling; rollback tested; observability defined
- Save:
  - Save to `docs/deployment/ReleasePlan.md` and `docs/deployment/Runbook.md`

</details>

Status:
- [ ] To-Do
- [ ] In Progress
- [ ] Done