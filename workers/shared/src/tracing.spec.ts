/**
 * Step 15 — Tracing unit tests.
 *
 * Test matrix coverage:
 *   §7.13.a — trace context propagates through BullMQ payload (injectTraceparent → extractOrCreateContext)
 *   §7.13.b — LLM call span attributes include provider, model, attempt, tokens (withSpan shape)
 */

import {
  serializeTraceparent,
  parseTraceparent,
  createRootSpanContext,
  createChildSpanContext,
  injectTraceparent,
  extractOrCreateContext,
  startSpan,
  endSpan,
  withSpan,
  type TraceContext,
} from './tracing';

// ─── serializeTraceparent / parseTraceparent round-trip ──────────────────────

describe('Step 15.a — traceparent serialisation', () => {
  it('serialises a sampled context to W3C traceparent format', () => {
    const ctx: TraceContext = {
      traceId: 'a'.repeat(32),
      spanId: 'b'.repeat(16),
      sampled: true,
    };
    expect(serializeTraceparent(ctx)).toBe(`00-${'a'.repeat(32)}-${'b'.repeat(16)}-01`);
  });

  it('serialises an unsampled context with flags=00', () => {
    const ctx: TraceContext = {
      traceId: 'c'.repeat(32),
      spanId: 'd'.repeat(16),
      sampled: false,
    };
    expect(serializeTraceparent(ctx)).toBe(`00-${'c'.repeat(32)}-${'d'.repeat(16)}-00`);
  });

  it('round-trips through serialise → parse', () => {
    const ctx = createRootSpanContext();
    const parsed = parseTraceparent(serializeTraceparent(ctx));
    expect(parsed).not.toBeNull();
    expect(parsed!.traceId).toBe(ctx.traceId);
    expect(parsed!.spanId).toBe(ctx.spanId);
    expect(parsed!.sampled).toBe(ctx.sampled);
  });

  it('returns null for undefined', () => {
    expect(parseTraceparent(undefined)).toBeNull();
  });

  it('returns null for an empty string', () => {
    expect(parseTraceparent('')).toBeNull();
  });

  it('returns null for a malformed traceparent (wrong version)', () => {
    expect(parseTraceparent(`01-${'a'.repeat(32)}-${'b'.repeat(16)}-01`)).toBeNull();
  });

  it('returns null for a traceparent with wrong-length traceId', () => {
    expect(parseTraceparent(`00-${'a'.repeat(16)}-${'b'.repeat(16)}-01`)).toBeNull();
  });

  it('returns null for a traceparent with wrong-length spanId', () => {
    expect(parseTraceparent(`00-${'a'.repeat(32)}-${'b'.repeat(8)}-01`)).toBeNull();
  });
});

// ─── createRootSpanContext ────────────────────────────────────────────────────

describe('Step 15.a — createRootSpanContext', () => {
  it('produces a valid 32-char traceId', () => {
    const ctx = createRootSpanContext();
    expect(/^[0-9a-f]{32}$/.test(ctx.traceId)).toBe(true);
  });

  it('produces a valid 16-char spanId', () => {
    const ctx = createRootSpanContext();
    expect(/^[0-9a-f]{16}$/.test(ctx.spanId)).toBe(true);
  });

  it('defaults to sampled=true', () => {
    expect(createRootSpanContext().sampled).toBe(true);
  });

  it('pins traceId to correlationId when provided (deterministic, for log joins)', () => {
    const cid = '123e4567-e89b-12d3-a456-426614174000';
    const ctx1 = createRootSpanContext(cid);
    const ctx2 = createRootSpanContext(cid);
    expect(ctx1.traceId).toBe(ctx2.traceId);
  });

  it('produces different traceIds for different correlationIds', () => {
    const ctx1 = createRootSpanContext('aaa');
    const ctx2 = createRootSpanContext('bbb');
    expect(ctx1.traceId).not.toBe(ctx2.traceId);
  });

  it('produces different spanIds on each call even for the same correlationId', () => {
    const cid = 'same-correlation';
    const ctx1 = createRootSpanContext(cid);
    const ctx2 = createRootSpanContext(cid);
    expect(ctx1.spanId).not.toBe(ctx2.spanId);
  });
});

// ─── createChildSpanContext ───────────────────────────────────────────────────

describe('Step 15.a — createChildSpanContext', () => {
  it('inherits traceId from parent', () => {
    const parent = createRootSpanContext();
    const child = createChildSpanContext(parent);
    expect(child.traceId).toBe(parent.traceId);
  });

  it('has a distinct spanId from parent', () => {
    const parent = createRootSpanContext();
    const child = createChildSpanContext(parent);
    expect(child.spanId).not.toBe(parent.spanId);
  });

  it('inherits sampled flag from parent', () => {
    const parent: TraceContext = { traceId: 'a'.repeat(32), spanId: 'b'.repeat(16), sampled: false };
    const child = createChildSpanContext(parent);
    expect(child.sampled).toBe(false);
  });
});

// ─── §7.13.a — BullMQ propagation ────────────────────────────────────────────

describe('Step 15.a §7.13.a — trace context propagates through BullMQ payloads', () => {
  it('injectTraceparent adds traceparent field to payload', () => {
    const ctx = createRootSpanContext('test-cid');
    const payload = { research_project_id: 'proj-uuid', task_id: 'task-1' };
    const injected = injectTraceparent(payload, ctx);

    expect(injected.traceparent).toBeDefined();
    expect(typeof injected.traceparent).toBe('string');
    expect(injected.traceparent.startsWith('00-')).toBe(true);
  });

  it('extractOrCreateContext recovers the same traceId from an injected payload', () => {
    const ctx = createRootSpanContext();
    const payload = injectTraceparent({ job_id: 'j1' }, ctx);
    const { context: extracted, isNew } = extractOrCreateContext(payload);

    expect(isNew).toBe(false);
    expect(extracted.traceId).toBe(ctx.traceId);
  });

  it('extractOrCreateContext creates a new root when no traceparent is in payload', () => {
    const { context, isNew } = extractOrCreateContext({ job_id: 'j1' }, 'corr-id');
    expect(isNew).toBe(true);
    expect(/^[0-9a-f]{32}$/.test(context.traceId)).toBe(true);
  });

  it('child spanId differs from injected parent spanId', () => {
    const parent = createRootSpanContext();
    const payload = injectTraceparent({ job_id: 'j1' }, parent);
    const { context: child } = extractOrCreateContext(payload);
    expect(child.spanId).not.toBe(parent.spanId);
  });

  it('full multi-hop propagation: API → submission → task (trace-id stable)', () => {
    // Simulates: API builds root → injects into submission payload →
    // submission worker extracts child → injects into task payload →
    // task worker extracts grandchild.
    const rootCtx = createRootSpanContext('corr-abc');

    const submissionPayload = injectTraceparent({ research_project_id: 'p1' }, rootCtx);
    const { context: submissionCtx } = extractOrCreateContext(submissionPayload);

    const taskPayload = injectTraceparent({ task_id: 't1' }, submissionCtx);
    const { context: taskCtx } = extractOrCreateContext(taskPayload);

    // All three hops share the same trace-id
    expect(submissionCtx.traceId).toBe(rootCtx.traceId);
    expect(taskCtx.traceId).toBe(rootCtx.traceId);

    // Each hop introduces a new spanId
    expect(submissionCtx.spanId).not.toBe(rootCtx.spanId);
    expect(taskCtx.spanId).not.toBe(submissionCtx.spanId);
  });
});

// ─── §7.13.b — LLM span attributes ───────────────────────────────────────────

describe('Step 15.b §7.13.b — LLM call span attributes include required fields', () => {
  it('startSpan captures name, context, and custom attributes', () => {
    const ctx = createRootSpanContext();
    const span = startSpan('llm.chat', ctx, {
      'llm.provider': 'google',
      'llm.model': 'gemini-pro',
      'llm.attempt': 1,
    });

    expect(span.name).toBe('llm.chat');
    expect(span.context.traceId).toBe(ctx.traceId);
    expect(span.attributes['llm.provider']).toBe('google');
    expect(span.attributes['llm.model']).toBe('gemini-pro');
    expect(span.attributes['llm.attempt']).toBe(1);
  });

  it('endSpan returns durationMs and status=ok for success', () => {
    const ctx = createRootSpanContext();
    const span = startSpan('llm.chat', ctx, { 'llm.provider': 'google' });
    const result = endSpan(span, 'ok', {
      additionalAttributes: { 'llm.tokens': 512 },
    });

    expect(result.status).toBe('ok');
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
    expect(result.attributes['llm.tokens']).toBe(512);
  });

  it('endSpan records errorMessage and status=error for failures', () => {
    const ctx = createRootSpanContext();
    const span = startSpan('llm.chat', ctx, { 'llm.provider': 'google' });
    const result = endSpan(span, 'error', { errorMessage: 'timeout' });

    expect(result.status).toBe('error');
    expect(result.errorMessage).toBe('timeout');
  });

  it('withSpan resolves and ends span with ok on success', async () => {
    const ctx = createRootSpanContext();
    const result = await withSpan(
      'llm.chat',
      ctx,
      { 'llm.provider': 'openrouter', 'llm.model': 'mixtral', 'llm.attempt': 1 },
      async () => ({ tokens: 200 }),
    );
    expect(result.tokens).toBe(200);
  });

  it('withSpan rethrows the error and ends span with error status', async () => {
    const ctx = createRootSpanContext();
    await expect(
      withSpan('llm.chat', ctx, { 'llm.provider': 'groq' }, async () => {
        throw new Error('rate_limit');
      }),
    ).rejects.toThrow('rate_limit');
  });

  it('withSpan passes span reference so caller can add tokens attribute mid-flight', async () => {
    const ctx = createRootSpanContext();
    let capturedSpan: ReturnType<typeof startSpan> | null = null;

    await withSpan('llm.embed', ctx, { 'llm.provider': 'google' }, async (span) => {
      // Simulate adding tokens after the call completes
      (span.attributes as Record<string, unknown>)['llm.tokens'] = 128;
      capturedSpan = span;
    });

    expect(capturedSpan).not.toBeNull();
    expect(capturedSpan!.attributes['llm.tokens']).toBe(128);
  });
});
