import { closeSocket } from './ws-close';

describe('closeSocket', () => {
  it('emits structured connect_error before closing the Engine.IO connection', () => {
    const client = {
      emit: jest.fn(),
      disconnect: jest.fn(),
      conn: {
        close: jest.fn(),
      },
    } as any;

    closeSocket(client, 4001, 'Unauthorized');

    expect(client.emit).toHaveBeenCalledWith('connect_error', {
      code: 4001,
      message: 'Unauthorized',
    });
    expect(client.conn.close).toHaveBeenCalledWith(4001, 'Unauthorized');
    expect(client.disconnect).not.toHaveBeenCalled();
  });

  it('falls back to Socket.io disconnect when the raw engine close is unavailable', () => {
    const client = {
      emit: jest.fn(),
      disconnect: jest.fn(),
    } as any;

    closeSocket(client, 4003, 'Forbidden');

    expect(client.emit).toHaveBeenCalledWith('connect_error', {
      code: 4003,
      message: 'Forbidden',
    });
    expect(client.disconnect).toHaveBeenCalledWith(true);
  });
});
