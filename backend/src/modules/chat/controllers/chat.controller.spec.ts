import { GUARDS_METADATA, HTTP_CODE_METADATA } from '@nestjs/common/constants';
import { HttpStatus } from '@nestjs/common';
import { ChatController } from './chat.controller';
import { ChatService } from '../services/chat.service';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { UsageLimitGuard } from '../../billing/guards/usage-limit.guard';
import {
  ChatResponseDto,
  PaginatedChatHistoryDto,
} from '../dto/chat-message.dto';

describe('ChatController', () => {
  let chatService: {
    sendMessage: jest.Mock;
    getChatHistory: jest.Mock;
    clearChatHistory: jest.Mock;
  };
  let controller: ChatController;

  beforeEach(() => {
    chatService = {
      sendMessage: jest.fn(),
      getChatHistory: jest.fn(),
      clearChatHistory: jest.fn(),
    };
    controller = new ChatController(chatService as unknown as ChatService);
  });

  describe('sendMessage', () => {
    it('should_delegate_to_service_with_project_user_and_dto_when_called', async () => {
      const response = { message: 'hi' } as ChatResponseDto;
      chatService.sendMessage.mockResolvedValue(response);

      await expect(
        controller.sendMessage('project-1', 'user-1', { message: 'hello' })
      ).resolves.toBe(response);
      expect(chatService.sendMessage).toHaveBeenCalledWith(
        'project-1',
        'user-1',
        { message: 'hello' }
      );
    });

    it('should_respond_with_http_200_when_configured', () => {
      const httpCode = Reflect.getMetadata(
        HTTP_CODE_METADATA,
        ChatController.prototype.sendMessage
      );
      expect(httpCode).toBe(HttpStatus.OK);
    });

    it('should_guard_send_with_the_usage_limit_guard_when_configured', () => {
      const guards: unknown[] = Reflect.getMetadata(
        GUARDS_METADATA,
        ChatController.prototype.sendMessage
      );
      expect(guards).toContain(UsageLimitGuard);
    });
  });

  describe('getChatHistory', () => {
    it('should_pass_validated_pagination_to_the_service_when_called', async () => {
      const page = {
        data: [],
        pagination: {},
      } as unknown as PaginatedChatHistoryDto;
      chatService.getChatHistory.mockResolvedValue(page);

      await expect(
        controller.getChatHistory('project-1', 'user-1', { page: 2, limit: 10 })
      ).resolves.toBe(page);
      expect(chatService.getChatHistory).toHaveBeenCalledWith(
        'project-1',
        'user-1',
        2,
        10
      );
    });
  });

  describe('clearChatHistory', () => {
    it('should_return_success_envelope_after_clearing_when_called', async () => {
      chatService.clearChatHistory.mockResolvedValue(undefined);

      await expect(
        controller.clearChatHistory('project-1', 'user-1')
      ).resolves.toEqual({ success: true });
      expect(chatService.clearChatHistory).toHaveBeenCalledWith(
        'project-1',
        'user-1'
      );
    });
  });

  it('should_protect_the_controller_with_the_jwt_auth_guard_at_class_level', () => {
    const guards: unknown[] = Reflect.getMetadata(
      GUARDS_METADATA,
      ChatController
    );
    expect(guards).toContain(JwtAuthGuard);
  });
});
