import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  OnGatewayConnection,
  OnGatewayDisconnect,
  ConnectedSocket,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { UseGuards } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { WsJwtGuard } from '../guards/ws-jwt.guard';
import { RedisPubSubService } from '../services/redis-pubsub.service';
import { AuthService, JwtPayload } from '../../auth/auth.service';
import { closeSocket } from '../utils/ws-close';
import {
  NOTIFICATION_EVENT_NAMES,
  SOCKET_IO_PATH,
  toRealtimeEvent,
} from '../websocket-event.schemas';
import type { RealtimeMessage } from '../websocket-event.schemas';

@WebSocketGateway({
  namespace: '/notifications',
  path: SOCKET_IO_PATH,
  cors: {
    origin: process.env.FRONTEND_URL || 'http://localhost:5173',
    credentials: true,
  },
})
@UseGuards(WsJwtGuard)
export class NotificationsGateway
  implements OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server!: Server;

  private roomSubscriptions = new Map<
    string,
    (message: RealtimeMessage) => void
  >();

  constructor(
    private readonly redisPubSub: RedisPubSubService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly authService: AuthService
  ) {}

  async handleConnection(client: Socket) {
    let userId = client.data.userId as string | undefined;

    // Guards are not guaranteed to populate `client.data` for connection lifecycle hooks.
    // We authenticate here as a defensive fallback so notifications don't hard-disconnect
    // even when the token is valid.
    if (!userId) {
      try {
        const handshake = client.handshake;
        const token = handshake.query?.token || handshake.auth?.token;

        if (typeof token === 'string') {
          const jwtConfig = this.configService.get('jwt');
          const secret = jwtConfig?.secret;
          if (secret) {
            const payload = this.jwtService.verify<JwtPayload>(token, {
              secret,
            });
            const user = await this.authService.validateUser(payload);
            if (user) {
              client.data.user = user;
              client.data.userId = user.id;
              userId = user.id;
            }
          }
        }
      } catch {
        // Intentionally ignore and fall through to disconnect.
      }
    }

    if (!userId) {
      closeSocket(client, 4001, 'Unauthorized');
      return;
    }

    const room = `user:${userId}:notifications`;
    await client.join(room);

    const channel = `notifications:${userId}`;
    const callback = (message: RealtimeMessage) => {
      const event = toRealtimeEvent(
        message,
        'notification:new',
        NOTIFICATION_EVENT_NAMES
      );
      client.nsp.to(room).emit(event.eventName, event.payload);
    };

    try {
      if (!this.roomSubscriptions.has(channel)) {
        await this.redisPubSub.subscribe(channel, callback);
        this.roomSubscriptions.set(channel, callback);
      }
    } catch (error) {
      // If Redis Pub/Sub is unavailable, we can't deliver notifications reliably.
      // Disconnect to avoid giving a false sense of "connected and receiving events".
      console.error('NotificationsGateway failed to subscribe:', error);
      client.disconnect();
      return;
    }

    client.data.room = room;
    client.data.userId = userId;
  }

  async handleDisconnect(client: Socket) {
    const userId = client.data.userId;
    if (userId) {
      const room = `user:${userId}:notifications`;
      await client.leave(room);

      const channel = `notifications:${userId}`;
      const subscribers = client.nsp.adapter.rooms.get(room);
      if (!subscribers || subscribers.size === 0) {
        await this.redisPubSub.unsubscribe(channel);
        this.roomSubscriptions.delete(channel);
      }
    }
  }

  @SubscribeMessage('join')
  async handleJoin(@ConnectedSocket() client: Socket) {
    const userId = client.data.userId;

    if (!userId) {
      return { success: false, error: 'Unauthorized' };
    }

    const room = `user:${userId}:notifications`;
    await client.join(room);

    const channel = `notifications:${userId}`;
    if (!this.roomSubscriptions.has(channel)) {
      const callback = (message: RealtimeMessage) => {
        const event = toRealtimeEvent(
          message,
          'notification:new',
          NOTIFICATION_EVENT_NAMES
        );
        client.nsp.to(room).emit(event.eventName, event.payload);
      };
      await this.redisPubSub.subscribe(channel, callback);
      this.roomSubscriptions.set(channel, callback);
    }

    client.data.room = room;

    return { success: true, room };
  }
}
