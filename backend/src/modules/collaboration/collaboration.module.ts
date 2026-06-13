import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { RedisModule } from '../../common/redis/redis.module';
import { AuthModule } from '../auth/auth.module';
import { NotificationQueue } from '../../common/queues/notification.queue';
import { JwtModule } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { BillingModule } from '../billing/billing.module';
import { ResearchAccessModule } from '../research-access/research-access.module';

import { RbacService } from './services/rbac.service';
import { ActivityLoggerService } from './services/activity-logger.service';
import { TeamInviteService } from './services/team-invite.service';
import { TeamMemberService } from './services/team-member.service';
import { CommentService } from './services/comment.service';
import { RedisPubSubService } from './services/redis-pubsub.service';
import { NotificationsService } from './services/notifications.service';

import { TeamManagementController } from './controllers/team-management.controller';
import { CommentsController } from './controllers/comments.controller';
import { ActivityController } from './controllers/activity.controller';

import { CollaborationGateway } from './gateways/collaboration.gateway';
import { ProgressGateway } from './gateways/progress.gateway';
import { NotificationsGateway } from './gateways/notifications.gateway';

@Module({
  imports: [
    PrismaModule,
    RedisModule,
    AuthModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const jwtConfig = configService.get('jwt');
        if (!jwtConfig?.secret) {
          throw new Error(
            'JWT_SECRET is not configured. Please set it in your .env file.'
          );
        }
        return {
          secret: jwtConfig.secret,
        };
      },
    }),
    ConfigModule,
    BillingModule,
    ResearchAccessModule,
  ],
  controllers: [
    TeamManagementController,
    CommentsController,
    ActivityController,
  ],
  providers: [
    NotificationQueue,
    RbacService,
    ActivityLoggerService,
    TeamInviteService,
    TeamMemberService,
    CommentService,
    RedisPubSubService,
    NotificationsService,
    CollaborationGateway,
    ProgressGateway,
    NotificationsGateway,
  ],
  exports: [RbacService, ActivityLoggerService],
})
export class CollaborationModule {}
