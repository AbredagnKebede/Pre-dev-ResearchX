import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { ChatHistoryQueryDto, SendChatMessageDto } from './chat-message.dto';

describe('ChatHistoryQueryDto', () => {
  it('should_coerce_string_query_params_to_numbers_when_transformed', () => {
    const dto = plainToInstance(ChatHistoryQueryDto, {
      page: '3',
      limit: '25',
    });

    expect(dto.page).toBe(3);
    expect(dto.limit).toBe(25);
    expect(validateSync(dto)).toHaveLength(0);
  });

  it('should_apply_defaults_when_params_are_absent', () => {
    const dto = plainToInstance(ChatHistoryQueryDto, {});

    expect(dto.page).toBe(1);
    expect(dto.limit).toBe(50);
    expect(validateSync(dto)).toHaveLength(0);
  });

  it('should_reject_out_of_range_limit_when_validated', () => {
    const dto = plainToInstance(ChatHistoryQueryDto, {
      page: '1',
      limit: '500',
    });

    expect(validateSync(dto).length).toBeGreaterThan(0);
  });
});

describe('SendChatMessageDto', () => {
  it('should_reject_empty_message_when_validated', () => {
    const dto = plainToInstance(SendChatMessageDto, { message: '' });

    expect(validateSync(dto).length).toBeGreaterThan(0);
  });

  it('should_reject_message_exceeding_max_length_when_validated', () => {
    const dto = plainToInstance(SendChatMessageDto, {
      message: 'a'.repeat(4001),
    });

    expect(validateSync(dto).length).toBeGreaterThan(0);
  });

  it('should_accept_a_valid_message_when_validated', () => {
    const dto = plainToInstance(SendChatMessageDto, {
      message: 'valid question',
    });

    expect(validateSync(dto)).toHaveLength(0);
  });
});
