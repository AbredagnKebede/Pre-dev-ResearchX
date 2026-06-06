import { ConfigService } from '@nestjs/config';
import { LLMTimeoutError } from '../errors/llm.errors';
import { GroqProvider } from './groq.provider';

type HandleErrorInternals = {
  handleError(error: unknown, timeout?: number): Error;
};

describe('GroqProvider error handling', () => {
  function createProvider() {
    return new GroqProvider({
      get: jest.fn((key: string) => {
        if (key === 'GROQ_API_KEY') return 'test-key';
        return undefined;
      }),
    } as unknown as ConfigService);
  }

  it('classifies OpenAI SDK timed-out messages as retryable timeout errors', () => {
    const provider = createProvider();

    const error = (provider as unknown as HandleErrorInternals).handleError(
      new Error('Request timed out.')
    );

    expect(error).toBeInstanceOf(LLMTimeoutError);
    expect(error.name).toBe('LLMTimeoutError');
  });

  it('classifies ETIMEDOUT errors as retryable timeout errors', () => {
    const provider = createProvider();
    const timeoutError = new Error('socket timed out') as Error & {
      code: string;
    };
    timeoutError.code = 'ETIMEDOUT';

    const error = (provider as unknown as HandleErrorInternals).handleError(
      timeoutError
    );

    expect(error).toBeInstanceOf(LLMTimeoutError);
    expect(error.name).toBe('LLMTimeoutError');
  });

  it('declares conservative structured-output capabilities', () => {
    expect(createProvider().getCapabilities()).toEqual({
      jsonObject: true,
      jsonSchema: false,
      strictJsonSchema: false,
      toolCalls: false,
    });
  });
});
