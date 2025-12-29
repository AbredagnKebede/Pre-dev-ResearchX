import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../../common/prisma/prisma.service';
import { LLMProviderName } from '../types/llm.types';
import * as crypto from 'crypto';

@Injectable()
export class UserApiKeyService {
  private readonly logger = new Logger(UserApiKeyService.name);
  private readonly algorithm = 'aes-256-gcm';
  private readonly keyLength = 32;
  private readonly ivLength = 16;
  private readonly saltLength = 64;
  private readonly tagLength = 16;
  private readonly tagPosition = this.saltLength + this.ivLength;
  private readonly encryptedPosition = this.tagPosition + this.tagLength;

  private encryptionKey: Buffer;

  constructor(private prisma: PrismaService) {
    const key = process.env.ENCRYPTION_KEY;
    if (!key) {
      this.logger.warn('ENCRYPTION_KEY not set. API keys will not be encrypted.');
      this.encryptionKey = crypto.randomBytes(this.keyLength);
    } else {
      this.encryptionKey = crypto.scryptSync(key, 'salt', this.keyLength);
    }
  }

  async setApiKey(
    userId: string,
    provider: LLMProviderName,
    apiKey: string,
    defaultChatModel?: string,
    defaultEmbedModel?: string,
  ): Promise<void> {
    const encrypted = this.encrypt(apiKey);

    const existing = await this.prisma.userApiKey.findFirst({
      where: {
        userId,
        provider,
      },
    });

    if (existing) {
      await this.prisma.userApiKey.update({
        where: { id: existing.id },
        data: {
          apiKeyEncrypted: encrypted,
          defaultChatModel,
          defaultEmbedModel,
          isActive: true,
          updatedAt: new Date(),
        },
      });
    } else {
      await this.prisma.userApiKey.create({
        data: {
          userId,
          provider,
          apiKeyEncrypted: encrypted,
          defaultChatModel,
          defaultEmbedModel,
          isActive: true,
        },
      });
    }

    this.logger.log(`API key set for user ${userId}, provider ${provider}`);
  }

  async getDefaultModels(
    userId: string,
    provider: LLMProviderName,
  ): Promise<{ chatModel?: string; embedModel?: string }> {
    const key = await this.prisma.userApiKey.findFirst({
      where: {
        userId,
        provider,
      },
      select: {
        defaultChatModel: true,
        defaultEmbedModel: true,
      },
    });

    return {
      chatModel: key?.defaultChatModel || undefined,
      embedModel: key?.defaultEmbedModel || undefined,
    };
  }

  async getApiKey(userId: string, provider: LLMProviderName): Promise<string | null> {
    const key = await this.prisma.userApiKey.findFirst({
      where: {
        userId,
        provider,
      },
    });

    if (!key || !key.isActive) {
      return null;
    }

    try {
      return this.decrypt(key.apiKeyEncrypted);
    } catch (error) {
      this.logger.error(`Failed to decrypt API key for user ${userId}, provider ${provider}`, error);
      return null;
    }
  }

  async deleteApiKey(userId: string, provider: LLMProviderName): Promise<void> {
    const result = await this.prisma.userApiKey.deleteMany({
      where: {
        userId,
        provider,
      },
    });

    if (result.count === 0) {
      throw new NotFoundException(`API key not found for provider ${provider}`);
    }

    this.logger.log(`API key deleted for user ${userId}, provider ${provider}`);
  }

  async listApiKeys(userId: string): Promise<Array<{ provider: LLMProviderName; isActive: boolean; lastUsedAt: Date | null }>> {
    const keys = await this.prisma.userApiKey.findMany({
      where: { userId },
      select: {
        provider: true,
        isActive: true,
        lastUsedAt: true,
      },
    });

    return keys.map((key: { provider: string; isActive: boolean; lastUsedAt: Date | null }) => ({
      provider: key.provider as LLMProviderName,
      isActive: key.isActive,
      lastUsedAt: key.lastUsedAt,
    }));
  }

  async updateLastUsed(userId: string, provider: LLMProviderName): Promise<void> {
    await this.prisma.userApiKey.updateMany({
      where: {
        userId,
        provider,
      },
      data: {
        lastUsedAt: new Date(),
      },
    });
  }

  private encrypt(text: string): string {
    const iv = crypto.randomBytes(this.ivLength);
    const salt = crypto.randomBytes(this.saltLength);
    const key = crypto.scryptSync(this.encryptionKey, salt, this.keyLength);

    const cipher = crypto.createCipheriv(this.algorithm, key, iv);
    let encrypted = cipher.update(text, 'utf8');
    encrypted = Buffer.concat([encrypted, cipher.final()]);
    const tag = cipher.getAuthTag();

    return Buffer.concat([salt, iv, tag, encrypted]).toString('base64');
  }

  private decrypt(encryptedData: string): string {
    const data = Buffer.from(encryptedData, 'base64');
    const salt = data.subarray(0, this.saltLength);
    const iv = data.subarray(this.saltLength, this.tagPosition);
    const tag = data.subarray(this.tagPosition, this.encryptedPosition);
    const encrypted = data.subarray(this.encryptedPosition);

    const key = crypto.scryptSync(this.encryptionKey, salt, this.keyLength);
    const decipher = crypto.createDecipheriv(this.algorithm, key, iv);
    decipher.setAuthTag(tag);

    let decrypted = decipher.update(encrypted);
    decrypted = Buffer.concat([decrypted, decipher.final()]);

    return decrypted.toString('utf8');
  }
}

