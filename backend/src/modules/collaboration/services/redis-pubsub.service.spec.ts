type MockRedis = {
  on: jest.Mock;
  subscribe: jest.Mock;
  unsubscribe: jest.Mock;
  quit: jest.Mock;
  emitMessage: (channel: string, message: string) => void;
};
const mockRedisInstances: MockRedis[] = [];

jest.mock('ioredis', () => {
  return jest.fn().mockImplementation(() => {
    const handlers = new Map<
      string,
      (channel: string, message: string) => void
    >();
    const instance = {
      on: jest.fn(
        (
          event: string,
          handler: (channel: string, message: string) => void
        ) => {
          handlers.set(event, handler);
        }
      ),
      subscribe: jest.fn().mockResolvedValue(1),
      unsubscribe: jest.fn().mockResolvedValue(1),
      quit: jest.fn().mockResolvedValue('OK'),
      emitMessage: (channel: string, message: string) =>
        handlers.get('message')?.(channel, message),
    };
    mockRedisInstances.push(instance);
    return instance;
  });
});

import { RedisPubSubService } from './redis-pubsub.service';

describe('RedisPubSubService', () => {
  beforeEach(() => {
    mockRedisInstances.length = 0;
  });

  it('subscribes once per channel and fans parsed messages to all callbacks', async () => {
    const service = new RedisPubSubService();
    const callbackA = jest.fn();
    const callbackB = jest.fn();

    await service.subscribe('collaboration:project-1', callbackA);
    await service.subscribe('collaboration:project-1', callbackB);
    mockRedisInstances[0]!.emitMessage(
      'collaboration:project-1',
      JSON.stringify({ type: 'comment:created' })
    );

    expect(mockRedisInstances[0]!.subscribe).toHaveBeenCalledTimes(1);
    expect(callbackA).toHaveBeenCalledWith({ type: 'comment:created' });
    expect(callbackB).toHaveBeenCalledWith({ type: 'comment:created' });
  });

  it('unsubscribes and quits the subscriber client during shutdown', async () => {
    const service = new RedisPubSubService();

    await service.subscribe('notifications:user-1', jest.fn());
    await service.unsubscribe('notifications:user-1');
    await service.onModuleDestroy();

    expect(mockRedisInstances[0]!.unsubscribe).toHaveBeenCalledWith(
      'notifications:user-1'
    );
    expect(mockRedisInstances[0]!.quit).toHaveBeenCalled();
  });
});
