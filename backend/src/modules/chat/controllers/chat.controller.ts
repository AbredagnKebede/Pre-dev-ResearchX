import {
  Controller,
  Post,
  Get,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { ChatService } from '../services/chat.service';
import { UsageLimitGuard } from '../../billing/guards/usage-limit.guard';
import { CheckChatLimit } from '../../billing/decorators/check-chat-limit.decorator';
import {
  SendChatMessageDto,
  ChatResponseDto,
  PaginatedChatHistoryDto,
} from '../dto/chat-message.dto';

@ApiTags('Chat (RAG)')
@Controller('research/:id/chat')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class ChatController {
  constructor(private readonly chatService: ChatService) {}

  @Post()
  @UseGuards(UsageLimitGuard)
  @CheckChatLimit()
  @HttpCode(HttpStatus.OK)
  async sendMessage(
    @Param('id') researchProjectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: SendChatMessageDto,
  ): Promise<ChatResponseDto> {
    return this.chatService.sendMessage(researchProjectId, userId, dto);
  }

  @Get('history')
  async getChatHistory(
    @Param('id') researchProjectId: string,
    @CurrentUser('id') userId: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ): Promise<PaginatedChatHistoryDto> {
    return this.chatService.getChatHistory(
      researchProjectId,
      userId,
      page ? parseInt(page, 10) : 1,
      limit ? parseInt(limit, 10) : 50,
    );
  }

  @Delete('history')
  @HttpCode(HttpStatus.OK)
  async clearChatHistory(
    @Param('id') researchProjectId: string,
    @CurrentUser('id') userId: string,
  ): Promise<{ success: true }> {
    await this.chatService.clearChatHistory(researchProjectId, userId);
    return { success: true };
  }
}
