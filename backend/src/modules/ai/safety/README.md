# AI · Safety

## Overview

The platform's **AI safety guardrail** — a deterministic, regex-based filter that
screens *research input* before it reaches the LLM pipeline and *agent output*
before it is persisted. It blocks prompt-injection / unsafe / system-prompt-leak
content and redacts PII and secrets. It is a defense-in-depth backstop that
complements (not replaces) the in-prompt injection fencing.

## Responsibilities

**Owns:** the detection pattern sets, the block/degrade/allow decision, the
`SafetyDecision` contract, and PII/secret redaction (`safety-redaction.ts`).
**Does not own:** enforcement (callers act on the decision — `research` blocks
submission, agents reject output), model invocation, or authorization.

## Architecture

- `safety.service.ts` — `checkResearchInput` (block on injection/unsafe, degrade
  on PII/secret, else allow) and `checkAgentOutput` (block on leak/injection/
  unsupported-advice, degrade on PII/secret). Pure, stateless.
- `safety-redaction.ts` — regex redaction of email/SSN/API-key/card/phone in
  text, plus deep `redactForLogs` that masks sensitive object keys recursively.
- `safety.types.ts` — `SafetyDecision<T>` / `SafetyFinding`.

## Interfaces

- `checkResearchInput<T>(dto): SafetyDecision<T>` — `{ action, findings,
  metadata, sanitized, userMessage? }`; `action ∈ block | degrade | allow`.
- `checkAgentOutput({ markdownReport, resultData }): SafetyDecision<…>`.
- `redactSensitiveText(s): string`, `redactForLogs<T>(value): T`.

## Dependencies

None beyond `@nestjs/common`. Pure, no I/O.

## Configuration

None. Pattern sets and `SAFETY_POLICY_VERSION` (`safety-policy-v1`) are
compile-time constants; the version is stamped into every decision's metadata for
auditability.

## Error Handling

Total functions — no throws. The decision is data: callers map `block` →
`BadRequestException` / output rejection. Sanitized copies are always returned so
even an allowed payload is safe to log.

**Known limitation (intentional):** detection is keyword/regex-based and can be
evaded by obfuscation; it is a coarse backstop layered behind the in-prompt
injection fencing added to the agent/synthesis prompts, not the sole defense.

## Running Locally

Pure library — exercised via its unit tests or transitively by the research
submission and agent-execution paths.

## Test Coverage

```bash
npx jest --coverage --collectCoverageFrom='modules/ai/safety/**/*.ts' \
  --collectCoverageFrom='!modules/ai/safety/**/*.spec.ts' modules/ai/safety
```

- **12 tests; 100% lines, 97% branches.** Covers **every detection category** on
  both input and output paths (injection, unsafe-request, policy-sensitive,
  system-prompt-leak, unsupported-advice, PII, secret) at the block/degrade/allow
  boundary, plus redaction of all PII/secret types and the recursive
  null/primitive/array/object branches.

## Changes from prior implementation

Removed gratuitous `as any` from the spec; cleared lint; added tests for the four
previously-untested detection categories and the redaction passthrough branch
(83% → 97% branch). No behavior change — the guardrail logic was already correct.
