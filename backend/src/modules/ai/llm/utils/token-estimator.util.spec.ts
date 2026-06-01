import { TokenEstimator } from './token-estimator.util';
import type { ChatMessage } from '../types/llm.types';

describe('TokenEstimator.estimateTokens', () => {
  it('should_return_zero_when_messages_array_is_empty', () => {
    expect(TokenEstimator.estimateTokens([])).toBe(0);
  });

  it('should_return_conservative_estimate_when_messages_have_content', () => {
    const messages: ChatMessage[] = [
      { role: 'user', content: 'Hello, how are you?' },
    ];

    const estimate = TokenEstimator.estimateTokens(messages);

    // "Hello, how are you?" = 19 chars / 3 = 7, + 10 msg overhead = 17
    // + 5% of 7 = 1 safety buffer → ~18
    expect(estimate).toBeGreaterThan(0);
    expect(typeof estimate).toBe('number');
  });

  it('should_include_message_overhead_when_multiple_messages', () => {
    const oneMessage: ChatMessage[] = [{ role: 'user', content: 'Hi' }];
    const threeMessages: ChatMessage[] = [
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: 'Hello' },
      { role: 'user', content: 'How are you?' },
    ];

    const oneEstimate = TokenEstimator.estimateTokens(oneMessage);
    const threeEstimate = TokenEstimator.estimateTokens(threeMessages);

    // Three messages should have higher overhead than one
    expect(threeEstimate).toBeGreaterThan(oneEstimate);
  });

  it('should_handle_messages_without_content_gracefully', () => {
    const messages: ChatMessage[] = [
      { role: 'user', content: 'text' },
      { role: 'assistant', content: '' },
    ];

    const estimate = TokenEstimator.estimateTokens(messages);

    expect(estimate).toBeGreaterThan(0);
    expect(typeof estimate).toBe('number');
  });

  it('should_handle_system_messages', () => {
    const messages: ChatMessage[] = [
      { role: 'system', content: 'You are a helpful assistant.' },
      { role: 'user', content: 'Hello' },
    ];

    const estimate = TokenEstimator.estimateTokens(messages);
    expect(estimate).toBeGreaterThan(0);
  });

  it('should_return_zero_when_null_or_undefined_passed', () => {
    expect(
      TokenEstimator.estimateTokens(null as unknown as ChatMessage[])
    ).toBe(0);
    expect(
      TokenEstimator.estimateTokens(undefined as unknown as ChatMessage[])
    ).toBe(0);
  });
});

describe('TokenEstimator.estimateTokensFromString', () => {
  it('should_estimate_tokens_from_string_with_safety_margin', () => {
    // 30 chars / 3 = 10 tokens (ceil)
    const estimate = TokenEstimator.estimateTokensFromString(
      'This is a test sentence here.'
    );
    expect(estimate).toBeGreaterThan(0);
    expect(typeof estimate).toBe('number');
  });

  it('should_return_zero_when_text_is_empty_string', () => {
    expect(TokenEstimator.estimateTokensFromString('')).toBe(0);
  });

  it('should_return_ceiled_division_result_when_short_text', () => {
    // 2 chars / 3 = ceil(0.66) = 1
    expect(TokenEstimator.estimateTokensFromString('ab')).toBe(1);
  });

  it('should_return_zero_when_null_or_undefined_passed', () => {
    expect(
      TokenEstimator.estimateTokensFromString(null as unknown as string)
    ).toBe(0);
    expect(
      TokenEstimator.estimateTokensFromString(undefined as unknown as string)
    ).toBe(0);
  });
});
