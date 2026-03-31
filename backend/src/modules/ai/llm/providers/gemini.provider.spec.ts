import { ConfigService } from '@nestjs/config';
import { GeminiProvider } from './gemini.provider';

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
});
