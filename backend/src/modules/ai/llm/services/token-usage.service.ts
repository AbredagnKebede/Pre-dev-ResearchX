import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../../common/prisma/prisma.service';
import { LLMProviderName } from '../types/llm.types';

export interface TokenUsageRecord {
  userId?: string;
  provider: LLMProviderName;
  model: string;
  operation: 'chat' | 'embed';
  promptTokens: number;
  completionTokens?: number;
  totalTokens: number;
  /**
   * SHA-256 prefix of the API key that fulfilled this request. Only set when
   * the request was leased through `LLMKeyPoolService.withKey`; the legacy
   * single-client path leaves this undefined and the column stays NULL.
   * Indexed as `(key_id, created_at)` for "spend per key over time" queries.
   */
  keyId?: string;
}

@Injectable()
export class TokenUsageService {
  private readonly logger = new Logger(TokenUsageService.name);

  constructor(private prisma: PrismaService) {}

  async recordUsage(record: TokenUsageRecord): Promise<void> {
    try {
      await this.prisma.lLMTokenUsage.create({
        data: {
          userId: record.userId,
          provider: record.provider,
          model: record.model,
          operation: record.operation,
          promptTokens: record.promptTokens,
          completionTokens: record.completionTokens,
          totalTokens: record.totalTokens,
          usedUserApiKey: false,
          keyId: record.keyId,
        },
      });
    } catch (error) {
      this.logger.error('Failed to record token usage', error);
    }
  }
}

