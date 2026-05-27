import {
  COLLABORATION_EVENT_NAMES,
  NOTIFICATION_EVENT_NAMES,
  PROGRESS_EVENT_NAMES,
  SOCKET_IO_PATH,
  toRealtimeEvent,
} from './websocket-event.schemas';

describe('websocket event schemas', () => {
  it('documents the Socket.io path separately from namespaces', () => {
    expect(SOCKET_IO_PATH).toBe('/ws');
  });

  it('allows known collaboration events', () => {
    const event = toRealtimeEvent(
      { type: 'comment:created', data: { comment_id: 'comment-1' } },
      'collaboration_event',
      COLLABORATION_EVENT_NAMES
    );

    expect(event).toMatchObject({
      eventName: 'comment:created',
      payload: {
        type: 'comment:created',
      },
    });
  });

  it('falls back when Redis payload type is unknown', () => {
    const event = toRealtimeEvent(
      { type: 'unexpected:event' },
      'progress_update',
      PROGRESS_EVENT_NAMES
    );

    expect(event.eventName).toBe('progress_update');
    expect(event.payload.type).toBe('progress_update');
  });

  it('normalizes notification event names', () => {
    const event = toRealtimeEvent(
      { data: { id: 'notification-1' } },
      'notification:new',
      NOTIFICATION_EVENT_NAMES
    );

    expect(event.eventName).toBe('notification:new');
    expect(event.payload.type).toBe('notification:new');
  });
});
