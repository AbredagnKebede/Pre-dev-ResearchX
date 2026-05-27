export const SOCKET_IO_PATH = '/ws';

export const COLLABORATION_EVENT_NAMES = [
  'comment:created',
  'comment:updated',
  'comment:deleted',
  'member:joined',
  'member:left',
  'member:role_changed',
  'activity:new',
] as const;

export const PROGRESS_EVENT_NAMES = ['progress_update'] as const;
export const NOTIFICATION_EVENT_NAMES = ['notification:new'] as const;

export type RealtimeMessage = {
  type?: unknown;
  research_id?: unknown;
  data?: unknown;
  timestamp?: unknown;
};

export function toRealtimeEvent(
  message: RealtimeMessage,
  fallbackEventName: string,
  allowedEventNames: readonly string[]
): { eventName: string; payload: Record<string, unknown> } {
  const eventName =
    typeof message?.type === 'string' &&
    allowedEventNames.includes(message.type)
      ? message.type
      : fallbackEventName;

  return {
    eventName,
    payload: {
      ...((message ?? {}) as Record<string, unknown>),
      type: eventName,
    },
  };
}
