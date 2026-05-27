import { Socket } from 'socket.io';

export function closeSocket(
  client: Socket,
  code: number,
  reason: string
): void {
  client.emit('connect_error', {
    code,
    message: reason,
  });

  const engine = client.conn as unknown as
    | { close?: (code: number, reason: string) => void }
    | undefined;
  if (engine?.close) {
    // Socket.IO does not expose close codes; use Engine.IO to comply with spec.
    engine.close(code, reason);
    return;
  }

  client.disconnect(true);
}
