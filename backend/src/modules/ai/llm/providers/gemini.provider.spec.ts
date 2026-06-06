import { ConfigService } from '@nestjs/config';
import { Logger } from '@nestjs/common';
import { GeminiProvider } from './gemini.provider';
import { LLMServiceUnavailableError } from '../errors/llm.errors';

describe('GeminiProvider structured-output capabilities', () => {
  it('declares JSON object and JSON schema support without strict schema/tool calls', () => {
    const provider = new GeminiProvider({
      get: jest.fn(),
    } as unknown as ConfigService);

    expect(provider.getCapabilities()).toEqual({
      jsonObject: true,
      jsonSchema: true,
      strictJsonSchema: false,
      toolCalls: false,
    });
  });

  it('logs upstream 503 and returns LLMServiceUnavailableError', () => {
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const provider = new GeminiProvider({
      get: jest.fn(),
    } as unknown as ConfigService);

    const err = (
      provider as unknown as { handleError: (e: unknown) => Error }
    ).handleError({
      status: 503,
      message: 'Service Unavailable from upstream',
    });

    expect(err).toBeInstanceOf(LLMServiceUnavailableError);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('Gemini upstream 503')
    );
    warnSpy.mockRestore();
  });
});
