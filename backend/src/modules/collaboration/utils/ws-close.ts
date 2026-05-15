import { Socket } from 'socket.io';

export function closeSocket(client: Socket, code: number, reason: string): void {
  client.emit('connect_error', {
    code,
    message: reason,
  });

  const engine = (client as any).conn;
  if (engine?.close) {
    // Socket.IO does not expose close codes; use Engine.IO to comply with spec.
    engine.close(code, reason);
    return;
  }

  client.disconnect(true);
}
