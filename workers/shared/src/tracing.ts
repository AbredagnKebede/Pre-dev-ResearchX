/**
 * Step 15 — Lightweight W3C TraceContext propagation.
 *
 * Architecture intent:
 *   - Propagates `traceparent` (W3C Trace Context v1) through BullMQ job
 *     payloads so a single correlation_id ties all four worker hops into one
 *     logical trace.
 *   - Each "span" is recorded as a structured log entry + metrics observation
 *     so traces are observable without requiring the full OTel SDK at deploy
 *     time. When OTel is added, only this module changes.
 *   - Callers interact exclusively through `startSpan` / `endSpan` / the
 *     `injectTraceparent` / `extractTraceparent` helpers. The underlying
 *     representation is opaque.
 *
 * W3C traceparent format: 00-<trace-id>-<parent-id>-<flags>
 *   trace-id  : 32 hex chars (128-bit)
 *   parent-id : 16 hex chars (64-bit span id)
 *   flags     : 2 hex chars (01 = sampled)
 */

import { createHash, randomBytes } from 'crypto';
import { createLogger } from './logger';
import { metrics } from './metrics';

const logger = createLogger('tracing');

// ─── TraceContext ─────────────────────────────────────────────────────────────

export interface TraceContext {
  traceId: string;
  spanId: string;
  /** Sampled flag from W3C spec; we default to sampled=true */
  sampled: boolean;
}

export interface Span {
  readonly context: TraceContext;
  readonly name: string;
  readonly startedAt: number;
  readonly attributes: Record<string, string | number | boolean>;
}

export interface SpanResult extends Span {
  readonly endedAt: number;
  readonly durationMs: number;
  readonly status: 'ok' | 'error';
  readonly errorMessage?: string;
}

// ─── ID generation ────────────────────────────────────────────────────────────

function hexBytes(n: number): string {
  return randomBytes(n).toString('hex');
}

function newTraceId(): string {
  return hexBytes(16);
}

function newSpanId(): string {
  return hexBytes(8);
}

// ─── TraceContext serialisation (W3C traceparent) ─────────────────────────────

/**
 * Serialises a TraceContext to the W3C `traceparent` header value.
 * Format: 00-<traceId>-<spanId>-<flags>
 */
export function serializeTraceparent(ctx: TraceContext): string {
  const flags = ctx.sampled ? '01' : '00';
  return `00-${ctx.traceId}-${ctx.spanId}-${flags}`;
}

/**
 * Parses a W3C `traceparent` header into a TraceContext.
 * Returns `null` on invalid input so callers start a fresh root span.
 */
export function parseTraceparent(value: string | undefined | null): TraceContext | null {
  if (!value) return null;
  const parts = value.split('-');
  if (parts.length < 4) return null;

  // `noUncheckedIndexedAccess` widens destructured tuple elements to
  // `string | undefined` even after the length check — narrow back via
  // explicit indexed access + an early-return guard. Cheaper than a runtime
  // tuple-cast and preserves the W3C-spec failure semantics.
  const version = parts[0];
  const traceId = parts[1];
  const spanId = parts[2];
  const flags = parts[3];
  if (!version || !traceId || !spanId || !flags) return null;

  if (version !== '00') return null;
  if (!/^[0-9a-f]{32}$/.test(traceId)) return null;
  if (!/^[0-9a-f]{16}$/.test(spanId)) return null;

  return {
    traceId,
    spanId,
    sampled: flags === '01',
  };
}

// ─── Root span creation ───────────────────────────────────────────────────────

/**
 * Creates a new root trace context (no parent). Used at the API boundary
 * (submission) or when a worker receives a job with no traceparent.
 */
export function createRootSpanContext(correlationId?: string): TraceContext {
  // Pin the trace-id to the correlation-id when present so Grafana/Loki can
  // cross-reference logs and traces on the same field without a join.
  const traceId = correlationId
    ? createHash('sha256').update(correlationId).digest('hex').slice(0, 32)
    : newTraceId();

  return {
    traceId,
    spanId: newSpanId(),
    sampled: true,
  };
}

/**
 * Creates a child span context: same traceId, new spanId.
 * The parent spanId becomes part of the child's log record, not the context
 * itself (W3C TraceContext does not carry parent-id in the header).
 */
export function createChildSpanContext(parent: TraceContext): TraceContext {
  return {
    traceId: parent.traceId,
    spanId: newSpanId(),
    sampled: parent.sampled,
  };
}

// ─── Span lifecycle ───────────────────────────────────────────────────────────

export function startSpan(
  name: string,
  context: TraceContext,
  attributes: Record<string, string | number | boolean> = {},
): Span {
  return { context, name, startedAt: Date.now(), attributes };
}

export function endSpan(
  span: Span,
  status: 'ok' | 'error',
  extra: { errorMessage?: string; additionalAttributes?: Record<string, string | number | boolean> } = {},
): SpanResult {
  const endedAt = Date.now();
  const durationMs = endedAt - span.startedAt;

  const result: SpanResult = {
    ...span,
    attributes: { ...span.attributes, ...(extra.additionalAttributes ?? {}) },
    endedAt,
    durationMs,
    status,
    ...(extra.errorMessage ? { errorMessage: extra.errorMessage } : {}),
  };

  // Structured log so Loki / CloudWatch / any JSON log aggregator can ingest
  // without needing an OTel collector. Maps to OTLP SpanKind=INTERNAL.
  if (span.context.sampled) {
    const logData = {
      traceId: span.context.traceId,
      spanId: span.context.spanId,
      spanName: span.name,
      durationMs,
      status,
      ...span.attributes,
      ...(extra.additionalAttributes ?? {}),
      ...(extra.errorMessage ? { errorMessage: extra.errorMessage } : {}),
    };

    if (status === 'error') {
      logger.error('span ended with error', logData);
    } else {
      logger.info('span completed', logData);
    }
  }

  metrics.observe('span_duration_ms', durationMs, {
    span_name: span.name,
    status,
  });

  return result;
}

/**
 * Convenience wrapper: runs `fn`, ends the span on completion/error.
 *
 * Usage:
 *   const result = await withSpan('llm.chat', ctx, { provider: 'google' }, async (span) => {
 *     const out = await llm.call();
 *     span.attributes['tokens'] = out.tokens;
 *     return out;
 *   });
 */
export async function withSpan<T>(
  name: string,
  context: TraceContext,
  attributes: Record<string, string | number | boolean>,
  fn: (span: Span) => Promise<T>,
): Promise<T> {
  const span = startSpan(name, context, attributes);
  try {
    const result = await fn(span);
    endSpan(span, 'ok');
    return result;
  } catch (error) {
    endSpan(span, 'error', {
      errorMessage: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}

// ─── BullMQ payload integration ───────────────────────────────────────────────

/**
 * Injects a `traceparent` field into a BullMQ job payload object.
 * Returns the mutated payload (or a new object if the input is frozen).
 */
export function injectTraceparent<T extends Record<string, unknown>>(
  payload: T,
  context: TraceContext,
): T & { traceparent: string } {
  return { ...payload, traceparent: serializeTraceparent(context) };
}

/**
 * Extracts a TraceContext from an incoming BullMQ job payload.
 * Creates a child span context from the parent, or a new root context when
 * the payload carries no traceparent (legacy jobs / first deploy).
 */
export function extractOrCreateContext(
  payload: Record<string, unknown>,
  correlationId?: string,
): { context: TraceContext; isNew: boolean } {
  const raw = typeof payload['traceparent'] === 'string' ? payload['traceparent'] : null;
  const parent = parseTraceparent(raw);

  if (parent) {
    return { context: createChildSpanContext(parent), isNew: false };
  }

  return { context: createRootSpanContext(correlationId), isNew: true };
}
