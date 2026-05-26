import { z } from 'zod';
import { Logger } from '@nestjs/common';
import {
  guardEmptyResponse,
  cleanLLMResponse,
  repairJson,
  parseJsonSafe,
  validateWithSchema,
  validateSemantics,
  runValidationPipeline,
  EmptyLLMResponseError,
  JsonParseError,
  SchemaValidationError,
} from './llm-output-pipeline';

// ─────────────────────────────────────────────────────────────────────────────
// guardEmptyResponse
// ─────────────────────────────────────────────────────────────────────────────

describe('guardEmptyResponse', () => {
  it('throws EmptyLLMResponseError on null', () => {
    expect(() => guardEmptyResponse(null)).toThrow(EmptyLLMResponseError);
  });

  it('throws EmptyLLMResponseError on undefined', () => {
    expect(() => guardEmptyResponse(undefined)).toThrow(EmptyLLMResponseError);
  });

  it('throws EmptyLLMResponseError on empty string', () => {
    expect(() => guardEmptyResponse('')).toThrow(EmptyLLMResponseError);
  });

  it('throws EmptyLLMResponseError on whitespace-only string', () => {
    expect(() => guardEmptyResponse('   \n\t  ')).toThrow(
      EmptyLLMResponseError
    );
  });

  it('returns trimmed string for valid input', () => {
    expect(guardEmptyResponse('  hello  ')).toBe('hello');
  });

  it('returns single-character input unchanged', () => {
    expect(guardEmptyResponse('x')).toBe('x');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// cleanLLMResponse
// ─────────────────────────────────────────────────────────────────────────────

describe('cleanLLMResponse', () => {
  it('strips BOM character from start of input', () => {
    const input = '\uFEFF{"key": "value"}';
    expect(cleanLLMResponse(input)).toBe('{"key": "value"}');
  });

  it('strips ```json ... ``` code fences', () => {
    const input = '```json\n{"a": 1}\n```';
    expect(cleanLLMResponse(input)).toBe('{"a": 1}');
  });

  it('strips bare ``` ... ``` code fences without language tag', () => {
    const input = '```\n{"a": 1}\n```';
    expect(cleanLLMResponse(input)).toBe('{"a": 1}');
  });

  it('strips double-wrapped code fences and extracts inner JSON', () => {
    const input = '```json\n```json\n{"nested": true}\n```\n```';
    const result = cleanLLMResponse(input);
    expect(JSON.parse(result)).toEqual({ nested: true });
  });

  it('strips leading prose before JSON object', () => {
    const input = 'Here is the analysis:\n{"result": "ok"}';
    expect(cleanLLMResponse(input)).toBe('{"result": "ok"}');
  });

  it('strips leading prose before JSON array', () => {
    const input = 'The data follows:\n[1, 2, 3]';
    expect(cleanLLMResponse(input)).toBe('[1, 2, 3]');
  });

  it('strips trailing prose after JSON', () => {
    const input = '{"done": true}\nHope this helps!';
    expect(cleanLLMResponse(input)).toBe('{"done": true}');
  });

  it('preserves already-clean JSON untouched', () => {
    const input = '{"clean": true, "list": [1, 2]}';
    expect(cleanLLMResponse(input)).toBe(input);
  });

  it('handles combined BOM + code fences + surrounding prose', () => {
    const input = '\uFEFFSure!\n```json\n{"combined": true}\n```\nLet me know!';
    expect(cleanLLMResponse(input)).toBe('{"combined": true}');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// repairJson
// ─────────────────────────────────────────────────────────────────────────────

describe('repairJson', () => {
  it('removes trailing comma before closing brace', () => {
    const input = '{"a": 1, "b": 2,}';
    expect(JSON.parse(repairJson(input))).toEqual({ a: 1, b: 2 });
  });

  it('removes trailing comma before closing bracket', () => {
    const input = '[1, 2, 3,]';
    expect(JSON.parse(repairJson(input))).toEqual([1, 2, 3]);
  });

  it('appends missing closing brace', () => {
    const input = '{"a": 1';
    const repaired = repairJson(input);
    expect(JSON.parse(repaired)).toEqual({ a: 1 });
  });

  it('appends missing closing bracket', () => {
    const input = '[1, 2, 3';
    const repaired = repairJson(input);
    expect(JSON.parse(repaired)).toEqual([1, 2, 3]);
  });

  it('handles nested unclosed structures', () => {
    const input = '{"outer": {"inner": [1, 2';
    const repaired = repairJson(input);
    const parsed = JSON.parse(repaired);
    expect(parsed).toEqual({ outer: { inner: [1, 2] } });
  });

  it('strips trailing comma before appending missing closers', () => {
    const input = '{"a": [1, 2,';
    const repaired = repairJson(input);
    expect(JSON.parse(repaired)).toEqual({ a: [1, 2] });
  });

  it('does not corrupt strings containing braces', () => {
    const input = '{"msg": "use {curly} and [square]"}';
    expect(JSON.parse(repairJson(input))).toEqual({
      msg: 'use {curly} and [square]',
    });
  });

  it('returns already-valid JSON unchanged', () => {
    const valid = '{"x": [1, 2, 3]}';
    expect(repairJson(valid)).toBe(valid);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// parseJsonSafe
// ─────────────────────────────────────────────────────────────────────────────

describe('parseJsonSafe', () => {
  it('parses valid JSON directly without repair', () => {
    expect(parseJsonSafe('{"key": "value"}')).toEqual({ key: 'value' });
  });

  it('parses valid JSON array', () => {
    expect(parseJsonSafe('[1, 2, 3]')).toEqual([1, 2, 3]);
  });

  it('repairs and parses JSON with trailing comma', () => {
    expect(parseJsonSafe('{"a": 1,}')).toEqual({ a: 1 });
  });

  it('repairs and parses JSON with missing closing brace', () => {
    expect(parseJsonSafe('{"a": 1')).toEqual({ a: 1 });
  });

  it('throws JsonParseError with details for completely unparseable input', () => {
    expect(() => parseJsonSafe('not json at all <html>')).toThrow(
      JsonParseError
    );

    try {
      parseJsonSafe('not json at all <html>');
    } catch (err) {
      expect(err).toBeInstanceOf(JsonParseError);
      const jsonErr = err as JsonParseError;
      expect(jsonErr.details).toBeDefined();
      expect(jsonErr.details!.raw).toContain('not json at all');
      expect(jsonErr.details!.repaired).toBeDefined();
    }
  });

  it('JsonParseError truncates raw preview to 500 chars', () => {
    const longInput = '{' + 'x'.repeat(600);
    try {
      parseJsonSafe(longInput);
    } catch (err) {
      const jsonErr = err as JsonParseError;
      expect(jsonErr.details!.raw!.length).toBeLessThanOrEqual(500);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// validateWithSchema
// ─────────────────────────────────────────────────────────────────────────────

describe('validateWithSchema', () => {
  const testSchema = z.object({
    name: z.string(),
    age: z.number(),
  });

  it('returns data when schema passes', () => {
    const data = { name: 'Alice', age: 30 };
    expect(validateWithSchema(data, testSchema)).toEqual(data);
  });

  it('throws SchemaValidationError with formatted issues on failure', () => {
    expect(() => validateWithSchema({ name: 123 }, testSchema)).toThrow(
      SchemaValidationError
    );

    try {
      validateWithSchema({ name: 123 }, testSchema);
    } catch (err) {
      const schemaErr = err as SchemaValidationError;
      expect(schemaErr.message).toContain('Schema validation failed');
      expect(schemaErr.zodError).toBeDefined();
      expect(schemaErr.zodError!.issues.length).toBeGreaterThan(0);
    }
  });

  it('includes field path in error message', () => {
    try {
      validateWithSchema({ name: 'Alice', age: 'old' }, testSchema);
    } catch (err) {
      expect((err as SchemaValidationError).message).toContain('age');
    }
  });

  it('calls logger.warn when logger is provided and schema fails', () => {
    const mockLogger = { warn: jest.fn() } as unknown as Logger;

    expect(() =>
      validateWithSchema({ name: 123 }, testSchema, mockLogger)
    ).toThrow(SchemaValidationError);

    expect(mockLogger.warn).toHaveBeenCalledTimes(1);
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Schema validation issues')
    );
  });

  it('does not call logger when schema passes', () => {
    const mockLogger = { warn: jest.fn() } as unknown as Logger;
    validateWithSchema({ name: 'Bob', age: 25 }, testSchema, mockLogger);
    expect(mockLogger.warn).not.toHaveBeenCalled();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// validateSemantics
// ─────────────────────────────────────────────────────────────────────────────

describe('validateSemantics', () => {
  it('returns valid: true for clean output', () => {
    const result = validateSemantics({
      analysis: 'Real findings about the market.',
    });
    expect(result.valid).toBe(true);
    expect(result.errors).toHaveLength(0);
    expect(result.warnings).toHaveLength(0);
  });

  it('detects prompt echo pattern: "you are an expert"', () => {
    const result = validateSemantics({
      text: 'You are an expert in market analysis.',
    });
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.stringContaining('echo prompt instructions'),
      ])
    );
  });

  it('detects prompt echo pattern: "please provide"', () => {
    const result = validateSemantics({
      text: 'Please provide a detailed analysis of this market.',
    });
    expect(result.valid).toBe(false);
    expect(result.errors[0]).toContain('please provide');
  });

  it('detects prompt echo pattern: "generate a json"', () => {
    const result = validateSemantics({
      text: 'Generate a JSON response with key findings.',
    });
    expect(result.valid).toBe(false);
  });

  it('detects placeholder text: [insert X here]', () => {
    const result = validateSemantics({ field: '[insert company name here]' });
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(
      expect.arrayContaining([expect.stringContaining('placeholder')])
    );
  });

  it('detects placeholder text: lorem ipsum', () => {
    const result = validateSemantics({ text: 'Lorem ipsum dolor sit amet' });
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(
      expect.arrayContaining([expect.stringContaining('placeholder')])
    );
  });

  it('detects {placeholder} pattern', () => {
    const result = validateSemantics({
      field: 'The {placeholder_value} is important',
    });
    expect(result.valid).toBe(false);
  });

  it('detects a vague sentinel value masquerading as analysis', () => {
    const result = validateSemantics({ market_size: 'not available' });
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.stringContaining('vague placeholder content'),
      ])
    );
  });

  it('returns warning for short output with long task description', () => {
    const shortOutput = { a: '1' };
    const longTask = 'x'.repeat(150);
    const result = validateSemantics(shortOutput, longTask);
    expect(result.warnings).toEqual(
      expect.arrayContaining([expect.stringContaining('too short')])
    );
  });

  it('does not warn about short output when task description is short', () => {
    const result = validateSemantics({ a: '1' }, 'Brief task');
    expect(result.warnings).toHaveLength(0);
  });

  it('collects multiple errors for combined issues', () => {
    const result = validateSemantics({
      instruction: 'You are an expert. [insert findings here]',
      filler: 'Lorem ipsum dolor sit amet',
    });
    expect(result.valid).toBe(false);
    expect(result.errors.length).toBeGreaterThanOrEqual(2);
  });

  it('only reports one echo error even with multiple echo patterns present', () => {
    const result = validateSemantics({
      text: 'You are an expert. Please provide a JSON. Your task is to analyze.',
    });
    const echoErrors = result.errors.filter(e =>
      e.includes('echo prompt instructions')
    );
    expect(echoErrors).toHaveLength(1);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// runValidationPipeline
// ─────────────────────────────────────────────────────────────────────────────

describe('runValidationPipeline', () => {
  const simpleSchema = z.object({
    status: z.string(),
    count: z.number(),
  });

  it('end-to-end: code-fenced JSON with trailing comma produces validated output', () => {
    const raw = '```json\n{"status": "ok", "count": 42,}\n```';
    const result = runValidationPipeline(raw, { schema: simpleSchema });
    expect(result).toEqual({ status: 'ok', count: 42 });
  });

  it('end-to-end: BOM + prose + missing closer still produces valid output', () => {
    const raw = '\uFEFFHere is the result:\n{"status": "done", "count": 7';
    const result = runValidationPipeline(raw, { schema: simpleSchema });
    expect(result).toEqual({ status: 'done', count: 7 });
  });

  it('throws EmptyLLMResponseError for null input', () => {
    expect(() => runValidationPipeline(null)).toThrow(EmptyLLMResponseError);
  });

  it('throws EmptyLLMResponseError for undefined input', () => {
    expect(() => runValidationPipeline(undefined)).toThrow(
      EmptyLLMResponseError
    );
  });

  it('throws JsonParseError for unparseable content', () => {
    expect(() => runValidationPipeline('completely invalid <xml>')).toThrow(
      JsonParseError
    );
  });

  it('throws SchemaValidationError when schema provided and data fails', () => {
    const raw = '{"status": 123, "count": "not_a_number"}';
    expect(() => runValidationPipeline(raw, { schema: simpleSchema })).toThrow(
      SchemaValidationError
    );
  });

  it('throws on semantic validation failure when output echoes prompt', () => {
    const raw = '{"text": "You are an expert in this domain"}';
    expect(() => runValidationPipeline(raw)).toThrow(
      /[Ss]emantic validation failed/
    );
  });

  it('passes when no schema is provided and output is clean', () => {
    const raw = '{"analysis": "Real data here", "score": 9}';
    const result = runValidationPipeline(raw);
    expect(result).toEqual({ analysis: 'Real data here', score: 9 });
  });

  it('logs semantic warnings via logger without throwing', () => {
    const mockLogger = { warn: jest.fn() } as unknown as Logger;
    const shortJson = '{"a": 1}';
    const longTask = 'A'.repeat(200);

    const result = runValidationPipeline(shortJson, {
      taskDescription: longTask,
      logger: mockLogger,
    });

    expect(result).toEqual({ a: 1 });
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Semantic warnings')
    );
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Error class identity checks
// ─────────────────────────────────────────────────────────────────────────────

describe('Error classes', () => {
  it('EmptyLLMResponseError has correct name and default message', () => {
    const err = new EmptyLLMResponseError();
    expect(err.name).toBe('EmptyLLMResponseError');
    expect(err.message).toBe('LLM returned empty response');
    expect(err).toBeInstanceOf(Error);
  });

  it('JsonParseError exposes details property', () => {
    const err = new JsonParseError('parse failed', {
      raw: 'abc',
      repaired: 'abc}',
    });
    expect(err.name).toBe('JsonParseError');
    expect(err.details).toEqual({ raw: 'abc', repaired: 'abc}' });
  });

  it('SchemaValidationError exposes zodError property', () => {
    const zodErr = new z.ZodError([]);
    const err = new SchemaValidationError('validation failed', zodErr);
    expect(err.name).toBe('SchemaValidationError');
    expect(err.zodError).toBe(zodErr);
  });
});
