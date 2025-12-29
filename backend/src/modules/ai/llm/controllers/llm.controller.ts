import {
  Controller,
  Post,
  Get,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  Request,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../auth/guards/jwt-auth.guard';
import { UserApiKeyService } from '../services/user-api-key.service';
import { TokenUsageService } from '../services/token-usage.service';
import { LLMAdapterService } from '../services/llm-adapter.service';
import { LLMProviderName } from '../types/llm.types';

interface SetApiKeyDto {
  provider: LLMProviderName;
  apiKey: string;
  defaultChatModel?: string;
  defaultEmbedModel?: string;
}

@Controller('llm')
@UseGuards(JwtAuthGuard)
export class LLMController {
  constructor(
    private userApiKeyService: UserApiKeyService,
    private tokenUsageService: TokenUsageService,
    private llmAdapterService: LLMAdapterService,
  ) {}

  @Post('api-keys')
  async setApiKey(@Request() req: any, @Body() dto: SetApiKeyDto): Promise<{ success: boolean }> {
    await this.userApiKeyService.setApiKey(
      req.user.id,
      dto.provider,
      dto.apiKey,
      dto.defaultChatModel,
      dto.defaultEmbedModel,
    );
    return { success: true };
  }

  @Get('api-keys')
  async listApiKeys(@Request() req: any) {
    return this.userApiKeyService.listApiKeys(req.user.id);
  }

  @Delete('api-keys/:provider')
  async deleteApiKey(@Request() req: any, @Param('provider') provider: LLMProviderName): Promise<{ success: boolean }> {
    await this.userApiKeyService.deleteApiKey(req.user.id, provider);
    return { success: true };
  }

  @Get('token-usage')
  async getTokenUsage(
    @Request() req: any,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('provider') provider?: LLMProviderName,
  ) {
    return this.tokenUsageService.getUsageStats(
      req.user.id,
      provider,
      startDate ? new Date(startDate) : undefined,
      endDate ? new Date(endDate) : undefined,
    );
  }

  @Get('health')
  async getHealth() {
    return this.llmAdapterService.checkHealth();
  }
}

