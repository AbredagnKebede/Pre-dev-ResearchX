import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { PassportModule } from '@nestjs/passport';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtStrategy } from './strategies/jwt.strategy';
import { GoogleStrategy } from './strategies/google.strategy';
import { GitHubStrategy } from './strategies/github.strategy';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { NotificationQueue } from '../../common/queues/notification.queue';
import { RedisModule } from '../../common/redis/redis.module';
import jwtConfig from '../../config/jwt.config';

@Module({
  imports: [
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const jwtConfigValues = configService.get('jwt');
        if (!jwtConfigValues?.secret) {
          throw new Error(
            'JWT_SECRET is not configured. Please set it in your .env file.'
          );
        }
        return {
          secret: jwtConfigValues.secret,
          signOptions: {
            expiresIn: jwtConfigValues.expiresIn || '7d',
          },
        };
      },
    }),
    ConfigModule.forFeature(jwtConfig),
    RedisModule,
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    JwtStrategy,
    GoogleStrategy,
    GitHubStrategy,
    JwtAuthGuard,
    RolesGuard,
    NotificationQueue,
  ],
  exports: [AuthService, JwtAuthGuard, RolesGuard],
})
export class AuthModule {}
