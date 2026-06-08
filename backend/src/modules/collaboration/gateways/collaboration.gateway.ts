import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  OnGatewayConnection,
  OnGatewayDisconnect,
  MessageBody,
  ConnectedSocket,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { UseGuards } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { WsJwtGuard } from '../guards/ws-jwt.guard';
import { RbacService } from '../services/rbac.service';
import { RedisPubSubService } from '../services/redis-pubsub.service';
import { closeSocket } from '../utils/ws-close';
import { AuthService, JwtPayload } from '../../auth/auth.service';
import {
  COLLABORATION_EVENT_NAMES,
  SOCKET_IO_PATH,
  toRealtimeEvent,
} from '../websocket-event.schemas';
import type { RealtimeMessage } from '../websocket-event.schemas';

@WebSocketGateway({
  namespace: /\/research\/[^/]+\/collaboration/,
  path: SOCKET_IO_PATH,
  cors: {
    origin: process.env.FRONTEND_URL || 'http://localhost:5173',
    credentials: true,
  },
})
@UseGuards(WsJwtGuard)
export class CollaborationGateway
  implements OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server!: Server;

  private roomSubscriptions = new Map<
    string,
    (message: RealtimeMessage) => void
  >();

  constructor(
    private readonly rbacService: RbacService,
    private readonly redisPubSub: RedisPubSubService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly authService: AuthService
  ) {}

  private getResearchIdFromNamespace(namespace: string): string | null {
    const match = namespace.match(/^\/research\/([^/]+)\/collaboration$/);
    return match?.[1] ?? null;
  }

  private async ensureUserId(client: Socket): Promise<string | null> {
    if (client.data.userId) return client.data.userId as string;

    const handshake = client.handshake;
    const token = handshake.query?.token || handshake.auth?.token;
    if (typeof token !== 'string') return null;

    const jwtConfig = this.configService.get('jwt');
    const secret = jwtConfig?.secret;
    if (!secret) return null;

    const payload = this.jwtService.verify<JwtPayload>(token, { secret });
    const user = await this.authService.validateUser(payload);
    if (!user) return null;

    client.data.user = user;
    client.data.userId = user.id;
    return user.id;
  }

  async handleConnection(client: Socket) {
    const userId = await this.ensureUserId(client);
    const researchId = this.getResearchIdFromNamespace(client.nsp.name);

    if (!researchId || !userId) {
      closeSocket(client, 4001, 'Unauthorized');
      return;
    }

    try {
      await this.rbacService.checkMinimumRole(researchId, userId, 'viewer');

      const room = `research:${researchId}`;
      await client.join(room);

      const channel = `collaboration:${researchId}`;
      const callback = (message: RealtimeMessage) => {
        const event = toRealtimeEvent(
          message,
          'collaboration_event',
          COLLABORATION_EVENT_NAMES
        );
        client.nsp.to(room).emit(event.eventName, event.payload);
      };

      if (!this.roomSubscriptions.has(channel)) {
        await this.redisPubSub.subscribe(channel, callback);
        this.roomSubscriptions.set(channel, callback);
      }

      client.data.researchId = researchId;
      client.data.room = room;
    } catch (error) {
      closeSocket(client, 4003, 'Forbidden');
    }
  }

  async handleDisconnect(client: Socket) {
    const researchId = client.data.researchId;
    if (researchId) {
      const room = `research:${researchId}`;
      await client.leave(room);

      const channel = `collaboration:${researchId}`;
      const subscribers = client.nsp.adapter.rooms.get(room);
      if (!subscribers || subscribers.size === 0) {
        await this.redisPubSub.unsubscribe(channel);
        this.roomSubscriptions.delete(channel);
      }
    }
  }

  @SubscribeMessage('join')
  async handleJoin(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { researchId: string }
  ) {
    const userId = client.data.userId;
    const namespaceResearchId = this.getResearchIdFromNamespace(
      client.nsp.name
    );
    const researchId = namespaceResearchId ?? data.researchId;

    try {
      if (
        namespaceResearchId &&
        data.researchId &&
        namespaceResearchId !== data.researchId
      ) {
        return { success: false, error: 'Mismatched research id' };
      }
      if (!researchId || !userId) {
        return { success: false, error: 'Unauthorized' };
      }

      await this.rbacService.checkMinimumRole(researchId, userId, 'viewer');

      const room = `research:${researchId}`;
      await client.join(room);

      const channel = `collaboration:${researchId}`;
      if (!this.roomSubscriptions.has(channel)) {
        const callback = (message: RealtimeMessage) => {
          const event = toRealtimeEvent(
            message,
            'collaboration_event',
            COLLABORATION_EVENT_NAMES
          );
          client.nsp.to(room).emit(event.eventName, event.payload);
        };
        await this.redisPubSub.subscribe(channel, callback);
        this.roomSubscriptions.set(channel, callback);
      }

      client.data.researchId = researchId;
      client.data.room = room;

      return { success: true, room };
    } catch (error) {
      return { success: false, error: 'Unauthorized' };
    }
  }
}
