import { CollaborationGateway } from './collaboration.gateway';
import { NotificationsGateway } from './notifications.gateway';
import { ProgressGateway } from './progress.gateway';
import type { Socket, Server } from 'socket.io';
import type { RbacService } from '../services/rbac.service';
import type { RedisPubSubService } from '../services/redis-pubsub.service';
import type { JwtService } from '@nestjs/jwt';
import type { ConfigService } from '@nestjs/config';
import type { AuthService } from '../../auth/auth.service';
import type { RealtimeMessage } from '../websocket-event.schemas';

type MockSocket = Socket & { roomEmit: jest.Mock };

function makeProjectSocket(namespace: string) {
  const rooms = new Map<string, Set<string>>();
  const emit = jest.fn();
  return {
    id: 'socket-1',
    data: { userId: 'user-1' },
    nsp: {
      name: namespace,
      to: jest.fn(() => ({ emit })),
      adapter: { rooms },
    },
    join: jest.fn(async (room: string) => {
      rooms.set(room, new Set(['socket-1']));
    }),
    leave: jest.fn(async (room: string) => {
      rooms.delete(room);
    }),
    emit: jest.fn(),
    roomEmit: emit,
    disconnect: jest.fn(),
    handshake: { auth: {} },
    conn: { close: jest.fn() },
  } as unknown as MockSocket;
}

describe('collaboration WebSocket gateways', () => {
  it('CollaborationGateway joins project room and subscribes to Redis channel', async () => {
    const rbac = { checkMinimumRole: jest.fn().mockResolvedValue(undefined) };
    const redis = {
      subscribe: jest.fn().mockResolvedValue(undefined),
      unsubscribe: jest.fn(),
    };
    const gateway = new CollaborationGateway(
      rbac as unknown as RbacService,
      redis as unknown as RedisPubSubService,
      {} as unknown as JwtService,
      {} as unknown as ConfigService,
      {} as unknown as AuthService
    );
    gateway.server = {} as unknown as Server;
    const socket = makeProjectSocket('/research/project-1/collaboration');

    await gateway.handleConnection(socket);

    expect(rbac.checkMinimumRole).toHaveBeenCalledWith(
      'project-1',
      'user-1',
      'viewer'
    );
    expect(socket.join).toHaveBeenCalledWith('research:project-1');
    expect(redis.subscribe).toHaveBeenCalledWith(
      'collaboration:project-1',
      expect.any(Function)
    );
  });

  it('CollaborationGateway emits normalized Redis payloads into the namespace room', async () => {
    const rbac = { checkMinimumRole: jest.fn().mockResolvedValue(undefined) };
    let callback: ((message: RealtimeMessage) => void) | undefined;
    const redis = {
      subscribe: jest.fn().mockImplementation(async (_channel, handler) => {
        callback = handler;
      }),
      unsubscribe: jest.fn(),
    };
    const gateway = new CollaborationGateway(
      rbac as unknown as RbacService,
      redis as unknown as RedisPubSubService,
      {} as unknown as JwtService,
      {} as unknown as ConfigService,
      {} as unknown as AuthService
    );
    const socket = makeProjectSocket('/research/project-1/collaboration');

    await gateway.handleConnection(socket);
    callback?.({ type: 'comment:created', data: { comment_id: 'comment-1' } });

    expect(socket.nsp.to).toHaveBeenCalledWith('research:project-1');
    expect(socket.roomEmit).toHaveBeenCalledWith(
      'comment:created',
      expect.objectContaining({ type: 'comment:created' })
    );
  });

  it('CollaborationGateway rejects mismatched join project ids', async () => {
    const rbac = { checkMinimumRole: jest.fn().mockResolvedValue(undefined) };
    const redis = {
      subscribe: jest.fn().mockResolvedValue(undefined),
      unsubscribe: jest.fn(),
    };
    const gateway = new CollaborationGateway(
      rbac as unknown as RbacService,
      redis as unknown as RedisPubSubService,
      {} as unknown as JwtService,
      {} as unknown as ConfigService,
      {} as unknown as AuthService
    );
    const socket = makeProjectSocket('/research/project-1/collaboration');

    await expect(
      gateway.handleJoin(socket, { researchId: 'project-2' })
    ).resolves.toEqual({
      success: false,
      error: 'Mismatched research id',
    });
  });

  it('CollaborationGateway supports explicit join for authorized sockets', async () => {
    const rbac = { checkMinimumRole: jest.fn().mockResolvedValue(undefined) };
    const redis = {
      subscribe: jest.fn().mockResolvedValue(undefined),
      unsubscribe: jest.fn(),
    };
    const gateway = new CollaborationGateway(
      rbac as unknown as RbacService,
      redis as unknown as RedisPubSubService,
      {} as unknown as JwtService,
      {} as unknown as ConfigService,
      {} as unknown as AuthService
    );
    const socket = makeProjectSocket('/research/project-1/collaboration');

    await expect(
      gateway.handleJoin(socket, { researchId: 'project-1' })
    ).resolves.toEqual({
      success: true,
      room: 'research:project-1',
    });
  });

  it('CollaborationGateway falls back to token auth for lifecycle connections', async () => {
    const rbac = { checkMinimumRole: jest.fn().mockResolvedValue(undefined) };
    const redis = {
      subscribe: jest.fn().mockResolvedValue(undefined),
      unsubscribe: jest.fn(),
    };
    const jwt = { verify: jest.fn().mockReturnValue({ sub: 'user-2' }) };
    const config = { get: jest.fn().mockReturnValue({ secret: 'secret' }) };
    const auth = {
      validateUser: jest.fn().mockResolvedValue({ id: 'user-2' }),
    };
    const gateway = new CollaborationGateway(
      rbac as unknown as RbacService,
      redis as unknown as RedisPubSubService,
      jwt as unknown as JwtService,
      config as unknown as ConfigService,
      auth as unknown as AuthService
    );
    const socket = makeProjectSocket('/research/project-1/collaboration');
    socket.data.userId = undefined;
    socket.handshake.auth.token = 'token';

    await gateway.handleConnection(socket);

    expect(socket.data.userId).toBe('user-2');
    expect(socket.join).toHaveBeenCalledWith('research:project-1');
  });

  it('CollaborationGateway closes forbidden users without subscribing', async () => {
    const rbac = {
      checkMinimumRole: jest.fn().mockRejectedValue(new Error('forbidden')),
    };
    const redis = {
      subscribe: jest.fn().mockResolvedValue(undefined),
      unsubscribe: jest.fn(),
    };
    const gateway = new CollaborationGateway(
      rbac as unknown as RbacService,
      redis as unknown as RedisPubSubService,
      {} as unknown as JwtService,
      {} as unknown as ConfigService,
      {} as unknown as AuthService
    );
    const socket = makeProjectSocket('/research/project-1/collaboration');

    await gateway.handleConnection(socket);

    expect(socket.conn.close).toHaveBeenCalledWith(4003, 'Forbidden');
    expect(redis.subscribe).not.toHaveBeenCalled();
  });

  it('CollaborationGateway closes unauthorized namespace connections', async () => {
    const rbac = { checkMinimumRole: jest.fn().mockResolvedValue(undefined) };
    const redis = {
      subscribe: jest.fn().mockResolvedValue(undefined),
      unsubscribe: jest.fn(),
    };
    const gateway = new CollaborationGateway(
      rbac as unknown as RbacService,
      redis as unknown as RedisPubSubService,
      {} as unknown as JwtService,
      {} as unknown as ConfigService,
      {} as unknown as AuthService
    );
    const socket = makeProjectSocket('/invalid');
    socket.data.userId = undefined;

    await gateway.handleConnection(socket);

    expect(socket.conn.close).toHaveBeenCalledWith(4001, 'Unauthorized');
  });

  it('ProgressGateway uses progress channel and namespace-local room cleanup', async () => {
    const rbac = { checkMinimumRole: jest.fn().mockResolvedValue(undefined) };
    const redis = {
      subscribe: jest.fn().mockResolvedValue(undefined),
      unsubscribe: jest.fn().mockResolvedValue(undefined),
    };
    const gateway = new ProgressGateway(
      rbac as unknown as RbacService,
      redis as unknown as RedisPubSubService,
      {} as unknown as JwtService,
      {} as unknown as ConfigService,
      {} as unknown as AuthService
    );
    gateway.server = {} as unknown as Server;
    const socket = makeProjectSocket('/research/project-1/progress');

    await gateway.handleConnection(socket);
    await gateway.handleDisconnect(socket);

    expect(redis.subscribe).toHaveBeenCalledWith(
      'progress:project-1',
      expect.any(Function)
    );
    expect(redis.unsubscribe).toHaveBeenCalledWith('progress:project-1');
  });

  it('ProgressGateway rejects unauthorized join attempts', async () => {
    const rbac = { checkMinimumRole: jest.fn().mockResolvedValue(undefined) };
    const redis = {
      subscribe: jest.fn().mockResolvedValue(undefined),
      unsubscribe: jest.fn(),
    };
    const gateway = new ProgressGateway(
      rbac as unknown as RbacService,
      redis as unknown as RedisPubSubService,
      {} as unknown as JwtService,
      {} as unknown as ConfigService,
      {} as unknown as AuthService
    );
    const socket = makeProjectSocket('/research/project-1/progress');
    socket.data.userId = undefined;

    await expect(
      gateway.handleJoin(socket, { researchId: 'project-1' })
    ).resolves.toEqual({
      success: false,
      error: 'Unauthorized',
    });
  });

  it('ProgressGateway emits progress payloads from Redis callbacks', async () => {
    const rbac = { checkMinimumRole: jest.fn().mockResolvedValue(undefined) };
    let callback: ((message: RealtimeMessage) => void) | undefined;
    const redis = {
      subscribe: jest.fn().mockImplementation(async (_channel, handler) => {
        callback = handler;
      }),
      unsubscribe: jest.fn(),
    };
    const gateway = new ProgressGateway(
      rbac as unknown as RbacService,
      redis as unknown as RedisPubSubService,
      {} as unknown as JwtService,
      {} as unknown as ConfigService,
      {} as unknown as AuthService
    );
    const socket = makeProjectSocket('/research/project-1/progress');

    await gateway.handleConnection(socket);
    callback?.({ type: 'progress:update', data: { status: 'running' } });

    expect(socket.roomEmit).toHaveBeenCalledWith(
      'progress_update',
      expect.objectContaining({ type: 'progress_update' })
    );
  });

  it('ProgressGateway returns unauthorized when RBAC rejects explicit join', async () => {
    const rbac = {
      checkMinimumRole: jest.fn().mockRejectedValue(new Error('forbidden')),
    };
    const redis = {
      subscribe: jest.fn().mockResolvedValue(undefined),
      unsubscribe: jest.fn(),
    };
    const gateway = new ProgressGateway(
      rbac as unknown as RbacService,
      redis as unknown as RedisPubSubService,
      {} as unknown as JwtService,
      {} as unknown as ConfigService,
      {} as unknown as AuthService
    );
    const socket = makeProjectSocket('/research/project-1/progress');

    await expect(
      gateway.handleJoin(socket, { researchId: 'project-1' })
    ).resolves.toEqual({
      success: false,
      error: 'Unauthorized',
    });
  });

  it('NotificationsGateway joins user notification room and subscribes to user channel', async () => {
    const redis = {
      subscribe: jest.fn().mockResolvedValue(undefined),
      unsubscribe: jest.fn(),
    };
    const gateway = new NotificationsGateway(
      redis as unknown as RedisPubSubService,
      {} as unknown as JwtService,
      {} as unknown as ConfigService,
      {} as unknown as AuthService
    );
    gateway.server = {} as unknown as Server;
    const socket = makeProjectSocket('/notifications');

    await gateway.handleConnection(socket);

    expect(socket.join).toHaveBeenCalledWith('user:user-1:notifications');
    expect(redis.subscribe).toHaveBeenCalledWith(
      'notifications:user-1',
      expect.any(Function)
    );
  });

  it('NotificationsGateway falls back to token auth when connection data is missing', async () => {
    const redis = {
      subscribe: jest.fn().mockResolvedValue(undefined),
      unsubscribe: jest.fn(),
    };
    const jwt = { verify: jest.fn().mockReturnValue({ sub: 'user-2' }) };
    const config = { get: jest.fn().mockReturnValue({ secret: 'secret' }) };
    const auth = {
      validateUser: jest.fn().mockResolvedValue({ id: 'user-2' }),
    };
    const gateway = new NotificationsGateway(
      redis as unknown as RedisPubSubService,
      jwt as unknown as JwtService,
      config as unknown as ConfigService,
      auth as unknown as AuthService
    );
    const socket = makeProjectSocket('/notifications');
    socket.data.userId = undefined;
    socket.handshake.auth.token = 'token';

    await gateway.handleConnection(socket);

    expect(socket.join).toHaveBeenCalledWith('user:user-2:notifications');
    expect(socket.data.userId).toBe('user-2');
  });

  it('NotificationsGateway rejects unauthenticated join requests', async () => {
    const redis = {
      subscribe: jest.fn().mockResolvedValue(undefined),
      unsubscribe: jest.fn(),
    };
    const gateway = new NotificationsGateway(
      redis as unknown as RedisPubSubService,
      {} as unknown as JwtService,
      {} as unknown as ConfigService,
      {} as unknown as AuthService
    );
    const socket = makeProjectSocket('/notifications');
    socket.data.userId = undefined;

    await expect(gateway.handleJoin(socket)).resolves.toEqual({
      success: false,
      error: 'Unauthorized',
    });
  });

  it('NotificationsGateway emits notification payloads from Redis callbacks', async () => {
    let callback: ((message: RealtimeMessage) => void) | undefined;
    const redis = {
      subscribe: jest.fn().mockImplementation(async (_channel, handler) => {
        callback = handler;
      }),
      unsubscribe: jest.fn(),
    };
    const gateway = new NotificationsGateway(
      redis as unknown as RedisPubSubService,
      {} as unknown as JwtService,
      {} as unknown as ConfigService,
      {} as unknown as AuthService
    );
    const socket = makeProjectSocket('/notifications');

    await gateway.handleConnection(socket);
    callback?.({ type: 'notification:new', data: { id: 'notification-1' } });

    expect(socket.roomEmit).toHaveBeenCalledWith(
      'notification:new',
      expect.objectContaining({ type: 'notification:new' })
    );
  });

  it('NotificationsGateway disconnects when Redis subscription fails', async () => {
    const consoleSpy = jest
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const redis = {
      subscribe: jest.fn().mockRejectedValue(new Error('redis down')),
      unsubscribe: jest.fn(),
    };
    const gateway = new NotificationsGateway(
      redis as unknown as RedisPubSubService,
      {} as unknown as JwtService,
      {} as unknown as ConfigService,
      {} as unknown as AuthService
    );
    const socket = makeProjectSocket('/notifications');

    await gateway.handleConnection(socket);

    expect(socket.disconnect).toHaveBeenCalled();
    consoleSpy.mockRestore();
  });
});
