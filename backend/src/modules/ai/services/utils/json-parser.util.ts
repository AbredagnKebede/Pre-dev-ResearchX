/**
 * JSON Parser Utilities
 *
 * Reusable utilities for parsing and cleaning JSON responses from LLMs.
 * Handles common issues like markdown code blocks and incomplete JSON.
 */

import { Logger } from '@nestjs/common';

/**
 * Remove markdown code blocks from JSON content
 */
export function cleanJsonResponse(content: string): string {
  let cleaned = content.trim();

  cleaned = cleaned.replace(/^```(?:json)?\s*\n?/i, '');
  cleaned = cleaned.replace(/\n?```\s*$/i, '');
  cleaned = cleaned.trim();

  // Models occasionally double-wrap; a second pass extracts the inner block.
  const jsonMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (jsonMatch && jsonMatch[1]) {
    cleaned = jsonMatch[1].trim();
  }

  return cleaned;
}

/**
 * Validate and fix incomplete JSON by closing unclosed brackets/braces
 * This handles cases where LLM responses are truncated mid-JSON.
 *
 * Closing delimiters MUST be emitted in reverse-open order (LIFO). Counting
 * braces and brackets independently and closing all braces before all brackets
 * corrupts nested structures — e.g. `{"a":[1,2` would become `{"a":[1,2}]`
 * (invalid) instead of `{"a":[1,2]}`. The open delimiters are therefore tracked
 * on an ordered stack.
 */
export function validateAndFixJson(content: string, logger?: Logger): string {
  let fixed = content.trim();

  // Track unclosed delimiters in open order, ignoring any inside strings.
  const openStack: Array<'{' | '['> = [];
  let insideString = false;
  let escapeNext = false;

  for (let i = 0; i < fixed.length; i++) {
    const char = fixed[i];

    if (escapeNext) {
      escapeNext = false;
      continue;
    }

    if (char === '\\') {
      escapeNext = true;
      continue;
    }

    if (char === '"') {
      insideString = !insideString;
      continue;
    }

    if (!insideString) {
      if (char === '{' || char === '[') {
        openStack.push(char);
      } else if (char === '}' || char === ']') {
        const expected = char === '}' ? '{' : '[';
        // Only pop a matching opener; a mismatched closer is left for
        // JSON.parse to surface rather than silently rebalanced here.
        if (openStack[openStack.length - 1] === expected) {
          openStack.pop();
        }
      }
    }
  }

  if (openStack.length > 0) {
    logger?.warn(
      `JSON appears incomplete: ${openStack.length} unclosed structure(s). Attempting to close...`
    );
    // Remove any trailing comma before appending the closers.
    fixed = fixed.replace(/,\s*$/, '');
    const closers = openStack
      .reverse()
      .map(open => (open === '{' ? '}' : ']'))
      .join('');
    fixed += closers;
  }

  return fixed;
}

/**
 * Extract the most likely JSON object from a response string.
 *
 * This is intentionally conservative: it trims obvious leading/trailing noise
 * (such as prose before the first `{` or after the last `}`) without trying
 * to "repair" arbitrarily malformed content. Structural repair is delegated
 * to `validateAndFixJson`.
 */
function extractJsonSegment(content: string): string {
  const trimmed = content.trim();

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');

  // If we cannot find a plausible JSON object, return the original content
  // and let downstream validation / parsing surface a clear error.
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    return trimmed;
  }

  return trimmed.substring(firstBrace, lastBrace + 1).trim();
}

/**
 * Parse and clean JSON content from LLM response.
 *
 * Responsibilities:
 * - Strip markdown code fences.
 * - Isolate the main JSON object from any surrounding prose.
 * - Perform minimal structural repair for truncated braces/brackets.
 * - Surface clear, debuggable errors when parsing still fails.
 */
export function parseJsonResponse<T>(content: string, logger?: Logger): T {
  try {
    let cleanedContent = cleanJsonResponse(content);
    cleanedContent = extractJsonSegment(cleanedContent);

    // An ellipsis signals the model truncated rather than finished; warn and
    // let JSON.parse fail fast instead of attempting aggressive repair.
    if (cleanedContent.includes('...')) {
      logger?.warn(
        'JSON response appears truncated (contains "..."). Parsing may fail and trigger a retry.'
      );
    }

    const structurallyValidated = validateAndFixJson(cleanedContent, logger);

    return JSON.parse(structurallyValidated) as T;
  } catch (error) {
    if (error instanceof SyntaxError) {
      // Bound the preview so a huge malformed payload cannot spam the logs.
      const contentPreview = content.substring(0, 500);
      const contentLength = content.length;
      logger?.error(
        `JSON parse error: ${error.message}. Content length: ${contentLength}, Preview: ${contentPreview}...`
      );
      throw new Error(`Invalid JSON response: ${error.message}`);
    }
    throw error;
  }
}
