import { WsJwtGuard } from './ws-jwt.guard';

function makeContext(client: any) {
  return {
    switchToWs: () => ({
      getClient: () => client,
    }),
  } as any;
}

function makeClient(token?: unknown) {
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
    const configService = { get: jest.fn().mockReturnValue({ secret: 'secret' }) };
    const authService = { validateUser: jest.fn().mockResolvedValue({ id: 'user-1' }) };
    const guard = new WsJwtGuard(jwtService as any, configService as any, authService as any);
    const client = makeClient('token');

    await expect(guard.canActivate(makeContext(client))).resolves.toBe(true);

    expect(jwtService.verify).toHaveBeenCalledWith('token', { secret: 'secret' });
    expect((client.data as any).userId).toBe('user-1');
  });

  it('rejects missing tokens with a structured socket close', async () => {
    const guard = new WsJwtGuard({} as any, { get: jest.fn() } as any, {} as any);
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
    const configService = { get: jest.fn().mockReturnValue({ secret: 'secret' }) };
    const authService = { validateUser: jest.fn().mockResolvedValue(null) };
    const guard = new WsJwtGuard(jwtService as any, configService as any, authService as any);
    const client = makeClient('token');

    await expect(guard.canActivate(makeContext(client))).resolves.toBe(false);

    expect(client.conn.close).toHaveBeenCalledWith(4001, 'Unauthorized');
  });
});
