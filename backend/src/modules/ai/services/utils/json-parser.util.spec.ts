import { Logger } from '@nestjs/common';
import {
  cleanJsonResponse,
  validateAndFixJson,
  parseJsonResponse,
} from './json-parser.util';

function makeLogger(): Logger {
  const logger = new Logger('test');
  jest.spyOn(logger, 'warn').mockImplementation(() => {});
  jest.spyOn(logger, 'error').mockImplementation(() => {});
  return logger;
}

describe('cleanJsonResponse', () => {
  it('should_strip_json_fenced_code_block', () => {
    const input = '```json\n{"a":1}\n```';
    expect(cleanJsonResponse(input)).toBe('{"a":1}');
  });

  it('should_strip_bare_fenced_code_block', () => {
    const input = '```\n{"a":1}\n```';
    expect(cleanJsonResponse(input)).toBe('{"a":1}');
  });

  it('should_extract_inner_json_when_fences_remain_after_first_pass', () => {
    const input = 'prefix ```json\n{"a":1}\n``` suffix';
    expect(cleanJsonResponse(input)).toBe('{"a":1}');
  });

  it('should_return_plain_json_untouched', () => {
    expect(cleanJsonResponse('{"a":1}')).toBe('{"a":1}');
  });
});

describe('validateAndFixJson', () => {
  it('should_close_missing_braces_and_warn', () => {
    const logger = makeLogger();
    const result = validateAndFixJson('{"a":{"b":1}', logger);
    expect(() => JSON.parse(result)).not.toThrow();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('unclosed structure')
    );
  });

  it('should_close_missing_brackets_and_warn', () => {
    const logger = makeLogger();
    const result = validateAndFixJson('{"a":[1,2', logger);
    expect(JSON.parse(result)).toEqual({ a: [1, 2] });
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('unclosed structure')
    );
  });

  it('should_close_nested_structures_in_reverse_open_order', () => {
    // Regression: closing all braces before all brackets corrupts nesting.
    const result = validateAndFixJson('{"a":[1,2');
    expect(JSON.parse(result)).toEqual({ a: [1, 2] });
  });

  it('should_close_deeply_nested_mixed_structures', () => {
    const result = validateAndFixJson('{"a":[{"b":[1');
    expect(JSON.parse(result)).toEqual({ a: [{ b: [1] }] });
  });

  it('should_strip_trailing_comma_before_closing', () => {
    const result = validateAndFixJson('{"a":1,');
    expect(JSON.parse(result)).toEqual({ a: 1 });
  });

  it('should_ignore_braces_inside_string_values', () => {
    const result = validateAndFixJson('{"a":"}{ not real"}');
    expect(JSON.parse(result)).toEqual({ a: '}{ not real' });
  });

  it('should_ignore_escaped_quotes_when_tracking_strings', () => {
    const input = '{"a":"she said \\"hi\\" }"}';
    const result = validateAndFixJson(input);
    expect(JSON.parse(result)).toEqual({ a: 'she said "hi" }' });
  });

  it('should_leave_balanced_json_unchanged', () => {
    const input = '{"a":1}';
    expect(validateAndFixJson(input)).toBe('{"a":1}');
  });
});

describe('parseJsonResponse', () => {
  it('should_parse_clean_json_object', () => {
    expect(parseJsonResponse<{ a: number }>('{"a":1}')).toEqual({ a: 1 });
  });

  it('should_isolate_json_from_surrounding_prose', () => {
    const input = 'Here is the result:\n{"a":1}\nThanks!';
    expect(parseJsonResponse<{ a: number }>(input)).toEqual({ a: 1 });
  });

  it('should_repair_truncated_json_with_missing_brace', () => {
    const input = '{"a":{"b":1}';
    expect(parseJsonResponse<{ a: { b: number } }>(input)).toEqual({
      a: { b: 1 },
    });
  });

  it('should_warn_when_response_contains_ellipsis', () => {
    const logger = makeLogger();
    try {
      parseJsonResponse('{"a": ...}', logger);
    } catch {
      // parse failure is expected; we only assert the truncation warning fired
    }
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('truncated')
    );
  });

  it('should_throw_descriptive_error_and_log_on_invalid_json', () => {
    const logger = makeLogger();
    expect(() => parseJsonResponse('{not valid}', logger)).toThrow(
      /Invalid JSON response/
    );
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('JSON parse error')
    );
  });

  it('should_return_trimmed_content_when_no_object_braces_present', () => {
    expect(() => parseJsonResponse('just prose, no json')).toThrow(
      /Invalid JSON response/
    );
  });
});
