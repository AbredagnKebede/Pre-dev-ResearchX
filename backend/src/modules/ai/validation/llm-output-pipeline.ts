import { z } from 'zod';
import { Logger } from '@nestjs/common';

// ─────────────────────────────────────────────────────────────────────────────
// Custom error types
// ─────────────────────────────────────────────────────────────────────────────

export class EmptyLLMResponseError extends Error {
  constructor(message = 'LLM returned empty response') {
    super(message);
    this.name = 'EmptyLLMResponseError';
  }
}

export class JsonParseError extends Error {
  constructor(
    message: string,
    public readonly details?: { raw?: string; repaired?: string }
  ) {
    super(message);
    this.name = 'JsonParseError';
  }
}

export class SchemaValidationError extends Error {
  constructor(
    message: string,
    public readonly zodError?: z.ZodError
  ) {
    super(message);
    this.name = 'SchemaValidationError';
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Step 1: Empty / null guard
// ─────────────────────────────────────────────────────────────────────────────

export function guardEmptyResponse(content: string | null | undefined): string {
  if (!content || content.trim().length === 0) {
    throw new EmptyLLMResponseError();
  }
  return content.trim();
}

// ─────────────────────────────────────────────────────────────────────────────
// Step 2: Response cleaning — strip code fences, BOM, surrounding prose
// ─────────────────────────────────────────────────────────────────────────────

export function cleanLLMResponse(raw: string): string {
  let cleaned = raw;

  cleaned = cleaned.replace(/^\uFEFF/, '');

  // Strip outermost ```json ... ``` or ``` ... ``` blocks
  cleaned = cleaned.replace(/^```(?:json)?\s*\n?/i, '');
  cleaned = cleaned.replace(/\n?```\s*$/i, '');

  // If code fences still exist inside (double-wrapped), extract inner content
  const innerFence = cleaned.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (innerFence?.[1]) {
    cleaned = innerFence[1].trim();
  }

  // Strip leading/trailing prose outside the JSON structure
  const firstBrace = cleaned.indexOf('{');
  const firstBracket = cleaned.indexOf('[');
  const start =
    firstBrace >= 0 && firstBracket >= 0
      ? Math.min(firstBrace, firstBracket)
      : Math.max(firstBrace, firstBracket);

  if (start > 0) {
    cleaned = cleaned.substring(start);
  }

  const lastBrace = cleaned.lastIndexOf('}');
  const lastBracket = cleaned.lastIndexOf(']');
  const end = Math.max(lastBrace, lastBracket);

  if (end >= 0 && end < cleaned.length - 1) {
    cleaned = cleaned.substring(0, end + 1);
  }

  return cleaned.trim();
}

// ─────────────────────────────────────────────────────────────────────────────
// Step 3: Structural JSON repair
// ─────────────────────────────────────────────────────────────────────────────

export function repairJson(input: string): string {
  let repaired = input;

  // Trailing commas before closing delimiters
  repaired = repaired.replace(/,\s*([}\]])/g, '$1');

  // Count braces/brackets to fix unclosed structures
  let openBraces = 0,
    closeBraces = 0;
  let openBrackets = 0,
    closeBrackets = 0;
  let insideString = false;
  let escapeNext = false;

  for (let i = 0; i < repaired.length; i++) {
    const ch = repaired[i];
    if (escapeNext) {
      escapeNext = false;
      continue;
    }
    if (ch === '\\') {
      escapeNext = true;
      continue;
    }
    if (ch === '"') {
      insideString = !insideString;
      continue;
    }
    if (!insideString) {
      if (ch === '{') openBraces++;
      else if (ch === '}') closeBraces++;
      else if (ch === '[') openBrackets++;
      else if (ch === ']') closeBrackets++;
    }
  }

  // Append missing closers (strip any trailing comma first)
  if (openBrackets > closeBrackets || openBraces > closeBraces) {
    repaired = repaired.replace(/,\s*$/, '');
  }
  repaired += ']'.repeat(Math.max(0, openBrackets - closeBrackets));
  repaired += '}'.repeat(Math.max(0, openBraces - closeBraces));

  return repaired;
}

// ─────────────────────────────────────────────────────────────────────────────
// Step 4: Parse JSON (with one repair pass on failure)
// ─────────────────────────────────────────────────────────────────────────────

export function parseJsonSafe(input: string): unknown {
  try {
    return JSON.parse(input);
  } catch (firstError) {
    const repaired = repairJson(input);
    try {
      return JSON.parse(repaired);
    } catch {
      const preview = input.substring(0, 500);
      throw new JsonParseError(
        `JSON parse failed after repair: ${firstError instanceof Error ? firstError.message : String(firstError)}`,
        { raw: preview, repaired: repaired.substring(0, 500) }
      );
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Step 5: Zod schema validation with lenient defaults
// ─────────────────────────────────────────────────────────────────────────────

export function validateWithSchema<T>(
  data: unknown,
  schema: z.ZodSchema<T>,
  logger?: Logger
): T {
  const result = schema.safeParse(data);

  if (result.success) {
    return result.data;
  }

  const issues = result.error.issues
    .map(i => `${i.path.join('.')}: ${i.message}`)
    .join('; ');

  if (logger) {
    logger.warn(`Schema validation issues: ${issues}`);
  }

  throw new SchemaValidationError(
    `Schema validation failed: ${issues}`,
    result.error
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Step 6: Semantic validation — domain-agnostic checks
// ─────────────────────────────────────────────────────────────────────────────

export interface SemanticValidationResult {
  valid: boolean;
  warnings: string[];
  errors: string[];
}

const PLACEHOLDER_PATTERNS = [
  /\[insert .* here\]/i,
  /\{.*placeholder.*\}/i,
  /lorem ipsum/i,
];

const VAGUE_SENTINEL_PATTERN =
  /"([^"]+)":"\s*(not available|n\/a|unknown|tbd|not specified|analysis completed)\s*"/i;

const ECHO_PATTERNS = [
  'you are an expert',
  'please provide',
  'generate a json',
  'your task is to',
  'respond with a json',
];

export function validateSemantics(
  output: Record<string, unknown>,
  taskDescription?: string
): SemanticValidationResult {
  const warnings: string[] = [];
  const errors: string[] = [];
  const text = JSON.stringify(output);

  // Prompt echo detection
  for (const pattern of ECHO_PATTERNS) {
    if (text.toLowerCase().includes(pattern)) {
      errors.push(`Output appears to echo prompt instructions: "${pattern}"`);
      break;
    }
  }

  // Placeholder detection
  for (const pattern of PLACEHOLDER_PATTERNS) {
    if (pattern.test(text)) {
      errors.push(`Output contains placeholder text: ${pattern}`);
    }
  }

  const vagueSentinel = text.match(VAGUE_SENTINEL_PATTERN);
  if (vagueSentinel) {
    errors.push(
      `Output contains vague placeholder content: "${vagueSentinel[2]}"`
    );
  }

  // Suspiciously short analysis for complex tasks
  if (taskDescription && taskDescription.length > 100 && text.length < 200) {
    warnings.push('Output seems too short for the task complexity');
  }

  return { valid: errors.length === 0, warnings, errors };
}

// ─────────────────────────────────────────────────────────────────────────────
// Combined pipeline: raw LLM string → typed, validated object
// ─────────────────────────────────────────────────────────────────────────────

export interface PipelineOptions<T> {
  schema?: z.ZodSchema<T>;
  /** Run semantic checks against this task description */
  taskDescription?: string;
  logger?: Logger;
}

export function runValidationPipeline<T = Record<string, unknown>>(
  rawContent: string | null | undefined,
  options: PipelineOptions<T> = {}
): T {
  const { schema, taskDescription, logger } = options;

  // Step 1: empty guard
  const nonEmpty = guardEmptyResponse(rawContent);

  // Step 2: clean
  const cleaned = cleanLLMResponse(nonEmpty);

  // Step 3+4: parse (includes repair attempt)
  const parsed = parseJsonSafe(cleaned);

  // Step 5: schema validation (if schema provided)
  let validated: T;
  if (schema) {
    validated = validateWithSchema(parsed, schema, logger);
  } else {
    validated = parsed as T;
  }

  // Step 6: semantic validation
  if (typeof validated === 'object' && validated !== null) {
    const semantics = validateSemantics(
      validated as Record<string, unknown>,
      taskDescription
    );
    if (!semantics.valid) {
      throw new Error(
        `Semantic validation failed: ${semantics.errors.join('; ')}`
      );
    }
    if (semantics.warnings.length > 0 && logger) {
      logger.warn(`Semantic warnings: ${semantics.warnings.join('; ')}`);
    }
  }

  return validated;
}
