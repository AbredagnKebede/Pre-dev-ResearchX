import { Injectable, CanActivate, ExecutionContext } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { AuthService, JwtPayload } from '../../auth/auth.service';
import { closeSocket } from '../utils/ws-close';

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
      closeSocket(client, 4001, 'Unauthorized');
      return false;
    }

    try {
      const jwtConfig = this.configService.get('jwt');
      const secret = jwtConfig?.secret;

      if (!secret) {
        closeSocket(client, 4001, 'Unauthorized');
        return false;
      }

      const payload = this.jwtService.verify<JwtPayload>(token, {
        secret,
      });

      const user = await this.authService.validateUser(payload);
      if (!user) {
        closeSocket(client, 4001, 'Unauthorized');
        return false;
      }

      client.data.user = user;
      client.data.userId = user.id;
      return true;
    } catch (error) {
      closeSocket(client, 4001, 'Unauthorized');
      return false;
    }
  }
}
