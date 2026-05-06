import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { resolve } from 'path';
import { AppController } from './app.controller';
import { PrismaModule } from './common/prisma/prisma.module';
import { RedisModule } from './common/redis/redis.module';
import { HealthModule } from './modules/health/health.module';
import { AuthModule } from './modules/auth/auth.module';
import { ResearchModule } from './modules/research/research.module';
import { UsersModule } from './modules/users/users.module';
import { AIModule } from './modules/ai/ai.module';
import { FilesModule } from './modules/files/files.module';
import { CollaborationModule } from './modules/collaboration/collaboration.module';
import { ChatModule } from './modules/chat/chat.module';
import { MonitoringModule } from './modules/monitoring/monitoring.module';
import { SchedulersModule } from './common/schedulers/schedulers.module';
import { BillingModule } from './modules/billing/billing.module';
import { AdminModule } from './modules/admin/admin.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      // Try multiple paths: root .env (from backend/), and also check process.cwd()
      envFilePath: [
        resolve(process.cwd(), '.env'),
        resolve(__dirname, '../.env'),
        resolve(process.cwd(), '../.env'),
      ],
      expandVariables: true,
    }),
    PrismaModule,
    RedisModule,
    HealthModule,
    AuthModule,
    ResearchModule,
    UsersModule,
    AIModule,
    FilesModule,
    CollaborationModule,
    ChatModule,
    MonitoringModule,
    SchedulersModule,
    BillingModule,
    AdminModule,
  ],
  controllers: [AppController],
  providers: [],
})
export class AppModule {}
