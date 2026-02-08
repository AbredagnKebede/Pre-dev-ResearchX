import { Injectable, CanActivate, ExecutionContext } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { AuthService, JwtPayload } from '../../auth/auth.service';

@Injectable()
export class WsJwtGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly authService: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const client = context.switchToWs().getClient();
    const handshake = client.handshake;

    const token = handshake.query?.token || handshake.auth?.token;

    if (!token || typeof token !== 'string') {
      client.disconnect();
      return false;
    }

    try {
      const jwtConfig = this.configService.get('jwt');
      const secret = jwtConfig?.secret;

      if (!secret) {
        client.disconnect();
        return false;
      }

      const payload = this.jwtService.verify<JwtPayload>(token, {
        secret,
      });

      const user = await this.authService.validateUser(payload);
      if (!user) {
        client.disconnect();
        return false;
      }

      client.data.user = user;
      client.data.userId = user.id;
      return true;
    } catch (error) {
      client.disconnect();
      return false;
    }
  }
}
