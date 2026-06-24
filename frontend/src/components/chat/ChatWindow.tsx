import type { ChatMessageDto } from '../../types';
import { ChatMessage } from './ChatMessage';

export interface ChatWindowProps {
  messages: ChatMessageDto[];
}

export function ChatWindow({ messages }: ChatWindowProps) {
  return (
    <div className="card chat-window">
      {messages.map((message) => (
        <ChatMessage key={message.id} message={message} />
      ))}
    </div>
  );
}
