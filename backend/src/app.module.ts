import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller';
import { PrismaModule } from './common/prisma/prisma.module';
import { HealthModule } from './modules/health/health.module';
import { AuthModule } from './modules/auth/auth.module';
import { ResearchModule } from './modules/research/research.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['../.env'], 
      expandVariables: true,
    }),
    PrismaModule,
    HealthModule,
    AuthModule,
    ResearchModule,
  ],
  controllers: [AppController],
  providers: [],
})
export class AppModule {}
