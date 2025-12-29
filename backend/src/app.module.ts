import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller';
import { PrismaModule } from './common/prisma/prisma.module';
import { RedisModule } from './common/redis/redis.module';
import { HealthModule } from './modules/health/health.module';
import { AuthModule } from './modules/auth/auth.module';
import { ResearchModule } from './modules/research/research.module';
import { UsersModule } from './modules/users/users.module';
import { AIModule } from './modules/ai/ai.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['../.env'], 
      expandVariables: true,
    }),
    PrismaModule,
    RedisModule,
    HealthModule,
    AuthModule,
    ResearchModule,
    UsersModule,
    AIModule,
  ],
  controllers: [AppController],
  providers: [],
})
export class AppModule {}
