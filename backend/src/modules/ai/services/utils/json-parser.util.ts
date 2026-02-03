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
  
  // Remove opening markdown code block
  cleaned = cleaned.replace(/^```(?:json)?\s*\n?/i, '');
  
  // Remove closing markdown code block
  cleaned = cleaned.replace(/\n?```\s*$/i, '');
  
  // Trim whitespace
  cleaned = cleaned.trim();
  
  // If still wrapped in code blocks, try more aggressive cleaning
  const jsonMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (jsonMatch && jsonMatch[1]) {
    cleaned = jsonMatch[1].trim();
  }
  
  return cleaned;
}

/**
 * Validate and fix incomplete JSON by closing unclosed brackets/braces
 * This handles cases where LLM responses are truncated mid-JSON
 */
export function validateAndFixJson(
  content: string,
  logger?: Logger,
): string {
  let fixed = content.trim();
  
  // Count braces and brackets, but ignore those inside strings
  let openBraces = 0;
  let closeBraces = 0;
  let openBrackets = 0;
  let closeBrackets = 0;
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
      if (char === '{') openBraces++;
      else if (char === '}') closeBraces++;
      else if (char === '[') openBrackets++;
      else if (char === ']') closeBrackets++;
    }
  }
  
  // If JSON appears incomplete, try to close unclosed structures
  if (openBraces > closeBraces) {
    logger?.warn(
      `JSON appears incomplete: ${openBraces} open braces vs ${closeBraces} close braces. Attempting to close...`,
    );
    const missingBraces = openBraces - closeBraces;
    // Remove any trailing comma before adding closing braces
    fixed = fixed.replace(/,\s*$/, '');
    fixed += '}'.repeat(missingBraces);
  }
  
  if (openBrackets > closeBrackets) {
    logger?.warn(
      `JSON appears incomplete: ${openBrackets} open brackets vs ${closeBrackets} close brackets. Attempting to close...`,
    );
    const missingBrackets = openBrackets - closeBrackets;
    // Remove any trailing comma before adding closing brackets
    fixed = fixed.replace(/,\s*$/, '');
    fixed += ']'.repeat(missingBrackets);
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
export function parseJsonResponse<T>(
  content: string,
  logger?: Logger,
): T {
  try {
    // Step 1: Clean content: remove markdown code blocks if present
    let cleanedContent = cleanJsonResponse(content);

    // Step 2: Isolate the JSON object from any surrounding explanation text
    cleanedContent = extractJsonSegment(cleanedContent);
    
    // Step 3: If the model clearly truncated the response with ellipsis,
    // let JSON.parse fail fast rather than attempting aggressive repair.
    if (cleanedContent.includes('...')) {
      logger?.warn(
        'JSON response appears truncated (contains "..."). Parsing may fail and trigger a retry.',
      );
    }
    
    // Step 4: Validate JSON structure before parsing
    const structurallyValidated = validateAndFixJson(cleanedContent, logger);
    
    return JSON.parse(structurallyValidated) as T;
  } catch (error) {
    if (error instanceof SyntaxError) {
      // Log the problematic content for debugging (truncated to avoid log spam)
      const contentPreview = content.substring(0, 500);
      const contentLength = content.length;
      logger?.error(
        `JSON parse error: ${error.message}. Content length: ${contentLength}, Preview: ${contentPreview}...`,
      );
      throw new Error(`Invalid JSON response: ${error.message}`);
    }
    throw error;
  }
}

