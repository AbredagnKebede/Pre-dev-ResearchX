import { ProgressGateway } from './progress.gateway';
import { NotificationsGateway } from './notifications.gateway';
import type { Socket, Server } from 'socket.io';
import type { RbacService } from '../services/rbac.service';
import type { RedisPubSubService } from '../services/redis-pubsub.service';
import type { JwtService } from '@nestjs/jwt';
import type { ConfigService } from '@nestjs/config';
import type { AuthService } from '../../auth/auth.service';
import type { RealtimeMessage } from '../websocket-event.schemas';

type MockSocket = Socket & { roomEmit: jest.Mock };

function makeSocket(
  namespace: string,
  opts: { userId?: string; token?: string } = {}
): MockSocket {
  const rooms = new Map<string, Set<string>>();
  const roomEmit = jest.fn();
  return {
    id: 'socket-1',
    data: opts.userId ? { userId: opts.userId } : {},
    handshake: { query: opts.token ? { token: opts.token } : {}, auth: {} },
    nsp: {
      name: namespace,
      to: jest.fn(() => ({ emit: roomEmit })),
      adapter: { rooms },
    },
    join: jest.fn(async (room: string) => {
      rooms.set(room, new Set(['socket-1']));
    }),
    leave: jest.fn(async (room: string) => {
      rooms.delete(room);
    }),
    emit: jest.fn(),
    disconnect: jest.fn(),
    conn: { close: jest.fn() },
    roomEmit,
  } as unknown as MockSocket;
}

describe('ProgressGateway', () => {
  let rbac: { checkMinimumRole: jest.Mock };
  let redis: { subscribe: jest.Mock; unsubscribe: jest.Mock };

  function build() {
    rbac = { checkMinimumRole: jest.fn().mockResolvedValue(undefined) };
    redis = {
      subscribe: jest.fn().mockResolvedValue(undefined),
      unsubscribe: jest.fn().mockResolvedValue(undefined),
    };
    const gateway = new ProgressGateway(
      rbac as unknown as RbacService,
      redis as unknown as RedisPubSubService,
      {} as unknown as JwtService,
      { get: jest.fn() } as unknown as ConfigService,
      {} as unknown as AuthService
    );
    gateway.server = {} as unknown as Server;
    return gateway;
  }

  it('should_join_room_and_subscribe_on_authorized_connection', async () => {
    const gateway = build();
    const socket = makeSocket('/research/project-1/progress', {
      userId: 'user-1',
    });

    await gateway.handleConnection(socket);

    expect(rbac.checkMinimumRole).toHaveBeenCalledWith(
      'project-1',
      'user-1',
      'viewer'
    );
    expect(socket.join).toHaveBeenCalledWith('research:project-1');
    expect(redis.subscribe).toHaveBeenCalledWith(
      'progress:project-1',
      expect.any(Function)
    );
  });

  it('should_close_socket_when_unauthenticated', async () => {
    const gateway = build();
    const socket = makeSocket('/research/project-1/progress'); // no userId, no token

    await gateway.handleConnection(socket);

    expect(socket.emit).toHaveBeenCalledWith(
      'connect_error',
      expect.objectContaining({ code: 4001 })
    );
    expect(redis.subscribe).not.toHaveBeenCalled();
  });

  it('should_close_socket_with_forbidden_when_rbac_denies', async () => {
    const gateway = build();
    rbac.checkMinimumRole.mockRejectedValue(new Error('forbidden'));
    const socket = makeSocket('/research/project-1/progress', {
      userId: 'user-1',
    });

    await gateway.handleConnection(socket);

    expect(socket.emit).toHaveBeenCalledWith(
      'connect_error',
      expect.objectContaining({ code: 4003 })
    );
  });

  it('should_emit_normalized_progress_events_from_redis', async () => {
    const gateway = build();
    let callback: ((message: RealtimeMessage) => void) | undefined;
    redis.subscribe.mockImplementation(async (_c, handler) => {
      callback = handler;
    });
    const socket = makeSocket('/research/project-1/progress', {
      userId: 'user-1',
    });

    await gateway.handleConnection(socket);
    callback?.({ type: 'progress_update', data: { percent: 50 } });

    expect(socket.roomEmit).toHaveBeenCalledWith(
      'progress_update',
      expect.objectContaining({ type: 'progress_update' })
    );
  });

  it('should_unsubscribe_when_last_member_disconnects', async () => {
    const gateway = build();
    const socket = makeSocket('/research/project-1/progress', {
      userId: 'user-1',
    });
    await gateway.handleConnection(socket);
    socket.data.researchId = 'project-1';

    await gateway.handleDisconnect(socket);

    expect(redis.unsubscribe).toHaveBeenCalledWith('progress:project-1');
  });

  it('should_reject_join_when_namespace_and_body_ids_mismatch', async () => {
    const gateway = build();
    const socket = makeSocket('/research/project-1/progress', {
      userId: 'user-1',
    });

    await expect(
      gateway.handleJoin(socket, { researchId: 'other-project' })
    ).resolves.toEqual({ success: false, error: 'Mismatched research id' });
  });

  it('should_join_via_handleJoin_when_authorized', async () => {
    const gateway = build();
    const socket = makeSocket('/research/project-1/progress', {
      userId: 'user-1',
    });

    await expect(
      gateway.handleJoin(socket, { researchId: 'project-1' })
    ).resolves.toEqual({ success: true, room: 'research:project-1' });
  });
});

describe('NotificationsGateway', () => {
  let redis: { subscribe: jest.Mock; unsubscribe: jest.Mock };
  let jwt: { verify: jest.Mock };
  let auth: { validateUser: jest.Mock };

  function build() {
    redis = {
      subscribe: jest.fn().mockResolvedValue(undefined),
      unsubscribe: jest.fn().mockResolvedValue(undefined),
    };
    jwt = { verify: jest.fn() };
    auth = { validateUser: jest.fn() };
    const gateway = new NotificationsGateway(
      redis as unknown as RedisPubSubService,
      jwt as unknown as JwtService,
      { get: jest.fn(() => ({ secret: 's' })) } as unknown as ConfigService,
      auth as unknown as AuthService
    );
    gateway.server = {} as unknown as Server;
    return gateway;
  }

  it('should_join_user_room_on_fast_path_when_data_userId_present', async () => {
    const gateway = build();
    const socket = makeSocket('/notifications', { userId: 'user-1' });

    await gateway.handleConnection(socket);

    expect(socket.join).toHaveBeenCalledWith('user:user-1:notifications');
    expect(redis.subscribe).toHaveBeenCalledWith(
      'notifications:user-1',
      expect.any(Function)
    );
  });

  it('should_authenticate_via_token_fallback_when_data_userId_absent', async () => {
    const gateway = build();
    jwt.verify.mockReturnValue({ sub: 'user-2' });
    auth.validateUser.mockResolvedValue({ id: 'user-2' });
    const socket = makeSocket('/notifications', { token: 'jwt-token' });

    await gateway.handleConnection(socket);

    expect(socket.join).toHaveBeenCalledWith('user:user-2:notifications');
  });

  it('should_close_socket_when_token_fallback_fails', async () => {
    const gateway = build();
    jwt.verify.mockImplementation(() => {
      throw new Error('bad token');
    });
    const socket = makeSocket('/notifications', { token: 'jwt-token' });

    await gateway.handleConnection(socket);

    expect(socket.emit).toHaveBeenCalledWith(
      'connect_error',
      expect.objectContaining({ code: 4001 })
    );
    expect(redis.subscribe).not.toHaveBeenCalled();
  });
});
