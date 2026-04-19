import { SetMetadata } from '@nestjs/common';

export const CHECK_CHAT_LIMIT_KEY = 'check_chat_limit';
export const CheckChatLimit = () => SetMetadata(CHECK_CHAT_LIMIT_KEY, true);
