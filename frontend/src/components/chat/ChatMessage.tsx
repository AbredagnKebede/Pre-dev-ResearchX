import type { ChatMessageDto } from '../../types';

export interface ChatMessageProps {
  message: ChatMessageDto;
}

export function ChatMessage({ message }: ChatMessageProps) {
  return (
    <div className={`chat-message chat-message-${message.role}`}>
      <div className="chat-bubble">{message.content}</div>
    </div>
  );
}
