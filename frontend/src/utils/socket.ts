import { io, Socket } from 'socket.io-client';
import { authStorage } from './auth';

export function createProjectSocket(projectId: string, namespace: 'collaboration' | 'progress'): Socket {
  return io(`/research/${projectId}/${namespace}`, {
    path: '/ws',
    auth: {
      token: authStorage.getToken(),
    },
    transports: ['websocket'],
  });
}

export function createNotificationsSocket(): Socket {
  return io('/notifications', {
    path: '/ws',
    auth: {
      token: authStorage.getToken(),
    },
    transports: ['websocket'],
  });
}
