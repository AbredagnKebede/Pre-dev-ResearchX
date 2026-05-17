import { FormEvent, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  clearChatHistory,
  getChatHistory,
  sendChatMessage,
} from '../utils/chatMonitoringApi';
import { ChatResponse } from '../utils/types';
import { ErrorMessage } from './ErrorMessage';

type Props = {
  projectId: string;
};

export function ResearchChatPanel({ projectId }: Props) {
  const queryClient = useQueryClient();
  const [message, setMessage] = useState('');
  const [latestResponse, setLatestResponse] = useState<ChatResponse | null>(null);

  const historyQuery = useQuery({
    queryKey: ['research-chat-history', projectId],
    queryFn: () => getChatHistory(projectId),
  });

  const sendMutation = useMutation({
    mutationFn: () => sendChatMessage(projectId, message.trim()),
    onSuccess: (response) => {
      setLatestResponse(response);
      setMessage('');
      queryClient.invalidateQueries({ queryKey: ['research-chat-history', projectId] });
    },
  });

  const clearMutation = useMutation({
    mutationFn: () => clearChatHistory(projectId),
    onSuccess: () => {
      setLatestResponse(null);
      queryClient.invalidateQueries({ queryKey: ['research-chat-history', projectId] });
    },
  });

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!message.trim() || sendMutation.isPending) return;
    sendMutation.mutate();
  };

  const messages = [...(historyQuery.data?.data || [])].reverse();

  return (
    <section className="mt-6 bg-white shadow sm:rounded-lg">
      <div className="px-4 py-5 sm:px-6">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-lg font-medium text-gray-900">Research Chat</h3>
            <p className="mt-1 text-sm text-gray-500">
              Ask questions grounded in the latest generated report.
            </p>
          </div>
          <button
            type="button"
            onClick={() => clearMutation.mutate()}
            disabled={clearMutation.isPending || messages.length === 0}
            className="text-sm text-red-600 hover:text-red-700 disabled:opacity-50"
          >
            Clear history
          </button>
        </div>
      </div>

      <div className="border-t border-gray-200 px-4 py-5 sm:px-6">
        {historyQuery.isError && (
          <ErrorMessage
            message={(historyQuery.error as any)?.response?.data?.message || 'Failed to load chat history'}
          />
        )}

        <div className="space-y-3">
          {messages.map((item) => (
            <div
              key={item.id}
              className={`rounded-lg p-3 text-sm ${
                item.role === 'user' ? 'bg-indigo-50 text-indigo-950' : 'bg-gray-50 text-gray-900'
              }`}
            >
              <p className="font-medium capitalize">{item.role}</p>
              <p className="mt-1 whitespace-pre-wrap">{item.content}</p>
            </div>
          ))}
          {messages.length === 0 && (
            <p className="text-sm text-gray-500">No chat messages yet.</p>
          )}
        </div>

        {latestResponse?.sources?.length ? (
          <div className="mt-4 rounded-lg border border-gray-200 p-3">
            <h4 className="text-sm font-medium text-gray-900">Sources</h4>
            <ul className="mt-2 space-y-2 text-sm text-gray-600">
              {latestResponse.sources.map((source) => (
                <li key={`${source.section_name}-${source.chunk_index}`}>
                  <span className="font-medium">{source.section_name}</span>
                  {typeof source.score === 'number' && (
                    <span className="ml-2 text-xs text-gray-500">
                      score {source.score.toFixed(3)}
                    </span>
                  )}
                  <p className="mt-1">{source.preview}</p>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {sendMutation.isError && (
          <div className="mt-4">
            <ErrorMessage
              message={(sendMutation.error as any)?.response?.data?.message || 'Failed to send chat message'}
            />
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4">
          <label className="block text-sm font-medium text-gray-700" htmlFor="chat-message">
            Message
          </label>
          <textarea
            id="chat-message"
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            rows={3}
            maxLength={4000}
            className="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:border-indigo-500 focus:ring-indigo-500 sm:text-sm"
            placeholder="What does the report say about competitors?"
          />
          <div className="mt-3 flex justify-end">
            <button
              type="submit"
              disabled={!message.trim() || sendMutation.isPending}
              className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {sendMutation.isPending ? 'Thinking...' : 'Send'}
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}
