import { PrismaService } from '../../../../common/prisma/prisma.service';
import {
  TokenUsageService,
  type TokenUsageRecord,
} from './token-usage.service';

function makeFakePrisma(): PrismaService {
  return {
    lLMTokenUsage: {
      create: jest.fn(async () => undefined),
    },
  } as unknown as PrismaService;
}

describe('TokenUsageService', () => {
  const record: TokenUsageRecord = {
    userId: 'user-1',
    provider: 'groq',
    model: 'llama-3.1-8b-instant',
    operation: 'chat',
    promptTokens: 50,
    completionTokens: 30,
    totalTokens: 80,
    keyId: 'key-1',
  };

  it('should_persist_token_usage_record_when_prisma_writes_successfully', async () => {
    const prisma = makeFakePrisma();
    const svc = new TokenUsageService(prisma);

    await svc.recordUsage(record);

    expect(prisma.lLMTokenUsage.create).toHaveBeenCalledWith({
      data: {
        userId: 'user-1',
        provider: 'groq',
        model: 'llama-3.1-8b-instant',
        operation: 'chat',
        promptTokens: 50,
        completionTokens: 30,
        totalTokens: 80,
        usedUserApiKey: false,
        keyId: 'key-1',
      },
    });
  });

  it('should_not_throw_when_prisma_write_fails', async () => {
    const prisma = makeFakePrisma();
    (prisma.lLMTokenUsage.create as jest.Mock).mockRejectedValue(
      new Error('connection lost')
    );
    const svc = new TokenUsageService(prisma);

    await expect(svc.recordUsage(record)).resolves.toBeUndefined();
  });

  it('should_pass_undefined_keyId_when_not_set', async () => {
    const prisma = makeFakePrisma();
    const svc = new TokenUsageService(prisma);
    const recordWithoutKey: TokenUsageRecord = {
      provider: 'google',
      model: 'gemini-2.5-flash',
      operation: 'embed',
      promptTokens: 10,
      totalTokens: 10,
    };

    await svc.recordUsage(recordWithoutKey);

    expect(prisma.lLMTokenUsage.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ keyId: undefined }),
      })
    );
  });
});
