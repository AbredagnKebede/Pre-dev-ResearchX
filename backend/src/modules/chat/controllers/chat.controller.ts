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
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { ChatService } from '../services/chat.service';
import { UsageLimitGuard } from '../../billing/guards/usage-limit.guard';
import { CheckChatLimit } from '../../billing/decorators/check-chat-limit.decorator';
import {
  SendChatMessageDto,
  ChatResponseDto,
  PaginatedChatHistoryDto,
  ChatHistoryQueryDto,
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
  @ApiOperation({ summary: 'Send a RAG-grounded chat message' })
  @ApiParam({ name: 'id', description: 'Research project ID' })
  @ApiResponse({ status: 200, type: ChatResponseDto })
  async sendMessage(
    @Param('id') researchProjectId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: SendChatMessageDto,
  ): Promise<ChatResponseDto> {
    return this.chatService.sendMessage(researchProjectId, userId, dto);
  }

  @Get('history')
  @ApiOperation({ summary: 'Get paginated chat history for the current user' })
  @ApiParam({ name: 'id', description: 'Research project ID' })
  @ApiResponse({ status: 200, type: PaginatedChatHistoryDto })
  async getChatHistory(
    @Param('id') researchProjectId: string,
    @CurrentUser('id') userId: string,
    @Query() query: ChatHistoryQueryDto,
  ): Promise<PaginatedChatHistoryDto> {
    return this.chatService.getChatHistory(
      researchProjectId,
      userId,
      query.page,
      query.limit,
    );
  }

  @Delete('history')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Clear chat history for the current user' })
  @ApiParam({ name: 'id', description: 'Research project ID' })
  @ApiResponse({
    status: 200,
    schema: { example: { success: true } },
  })
  async clearChatHistory(
    @Param('id') researchProjectId: string,
    @CurrentUser('id') userId: string,
  ): Promise<{ success: true }> {
    await this.chatService.clearChatHistory(researchProjectId, userId);
    return { success: true };
  }
}
