import { ExecutionContext } from '@nestjs/common';
import type { JwtService } from '@nestjs/jwt';
import type { ConfigService } from '@nestjs/config';
import type { AuthService } from '../../auth/auth.service';
import { WsJwtGuard } from './ws-jwt.guard';

type MockClient = {
  handshake: {
    query?: Record<string, unknown>;
    auth?: Record<string, unknown>;
  };
  data: Record<string, unknown>;
  emit: jest.Mock;
  disconnect: jest.Mock;
  conn: { close: jest.Mock };
};

function makeContext(client: MockClient) {
  return {
    switchToWs: () => ({
      getClient: () => client,
    }),
  } as unknown as ExecutionContext;
}

function makeClient(token?: unknown): MockClient {
  return {
    handshake: {
      auth: token === undefined ? {} : { token },
      query: {},
    },
    data: {},
    emit: jest.fn(),
    disconnect: jest.fn(),
    conn: { close: jest.fn() },
  };
}

describe('WsJwtGuard', () => {
  it('authenticates valid socket tokens and stores user data', async () => {
    const jwtService = { verify: jest.fn().mockReturnValue({ sub: 'user-1' }) };
    const configService = {
      get: jest.fn().mockReturnValue({ secret: 'secret' }),
    };
    const authService = {
      validateUser: jest.fn().mockResolvedValue({ id: 'user-1' }),
    };
    const guard = new WsJwtGuard(
      jwtService as unknown as JwtService,
      configService as unknown as ConfigService,
      authService as unknown as AuthService
    );
    const client = makeClient('token');

    await expect(guard.canActivate(makeContext(client))).resolves.toBe(true);

    expect(jwtService.verify).toHaveBeenCalledWith('token', {
      secret: 'secret',
    });
    expect(client.data.userId).toBe('user-1');
  });

  it('rejects missing tokens with a structured socket close', async () => {
    const guard = new WsJwtGuard(
      {} as unknown as JwtService,
      { get: jest.fn() } as unknown as ConfigService,
      {} as unknown as AuthService
    );
    const client = makeClient();

    await expect(guard.canActivate(makeContext(client))).resolves.toBe(false);

    expect(client.emit).toHaveBeenCalledWith('connect_error', {
      code: 4001,
      message: 'Unauthorized',
    });
    expect(client.conn.close).toHaveBeenCalledWith(4001, 'Unauthorized');
  });

  it('rejects invalid users after token verification', async () => {
    const jwtService = { verify: jest.fn().mockReturnValue({ sub: 'user-1' }) };
    const configService = {
      get: jest.fn().mockReturnValue({ secret: 'secret' }),
    };
    const authService = { validateUser: jest.fn().mockResolvedValue(null) };
    const guard = new WsJwtGuard(
      jwtService as unknown as JwtService,
      configService as unknown as ConfigService,
      authService as unknown as AuthService
    );
    const client = makeClient('token');

    await expect(guard.canActivate(makeContext(client))).resolves.toBe(false);

    expect(client.conn.close).toHaveBeenCalledWith(4001, 'Unauthorized');
  });
});
