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
import { WsJwtGuard } from '../guards/ws-jwt.guard';
import { RbacService } from '../services/rbac.service';
import { RedisPubSubService } from '../services/redis-pubsub.service';

@WebSocketGateway({
  namespace: '/research',
  cors: {
    origin: process.env.FRONTEND_URL || 'http://localhost:5173',
    credentials: true,
  },
})
@UseGuards(WsJwtGuard)
export class CollaborationGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: Server;

  private roomSubscriptions = new Map<string, (message: any) => void>();

  constructor(
    private readonly rbacService: RbacService,
    private readonly redisPubSub: RedisPubSubService,
  ) {}

  async handleConnection(client: Socket) {
    const userId = client.data.userId;
    const researchId = client.handshake.query.researchId as string;

    if (!researchId) {
      client.disconnect();
      return;
    }

    try {
      await this.rbacService.checkMinimumRole(researchId, userId, 'viewer');

      const room = `research:${researchId}:collaboration`;
      await client.join(room);

      const channel = `collaboration:${researchId}`;
      const callback = (message: any) => {
        this.server.to(room).emit('collaboration_event', message);
      };

      if (!this.roomSubscriptions.has(channel)) {
        await this.redisPubSub.subscribe(channel, callback);
        this.roomSubscriptions.set(channel, callback);
      }

      client.data.researchId = researchId;
      client.data.room = room;
    } catch (error) {
      client.disconnect();
    }
  }

  async handleDisconnect(client: Socket) {
    const researchId = client.data.researchId;
    if (researchId) {
      const room = `research:${researchId}:collaboration`;
      await client.leave(room);

      const channel = `collaboration:${researchId}`;
      const subscribers = await this.server.sockets.adapter.rooms.get(room);
      if (!subscribers || subscribers.size === 0) {
        await this.redisPubSub.unsubscribe(channel);
        this.roomSubscriptions.delete(channel);
      }
    }
  }

  @SubscribeMessage('join')
  async handleJoin(@ConnectedSocket() client: Socket, @MessageBody() data: { researchId: string }) {
    const userId = client.data.userId;
    const researchId = data.researchId;

    try {
      await this.rbacService.checkMinimumRole(researchId, userId, 'viewer');

      const room = `research:${researchId}:collaboration`;
      await client.join(room);

      const channel = `collaboration:${researchId}`;
      if (!this.roomSubscriptions.has(channel)) {
        const callback = (message: any) => {
          this.server.to(room).emit('collaboration_event', message);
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
