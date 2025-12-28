import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-github2';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class GitHubStrategy extends PassportStrategy(Strategy, 'github') {
  constructor(configService: ConfigService) {
    super({
      clientID: configService.get<string>('GITHUB_CLIENT_ID'),
      clientSecret: configService.get<string>('GITHUB_CLIENT_SECRET'),
      callbackURL: configService.get<string>('GITHUB_CALLBACK_URL'),
      scope: ['user:email'],
    });
  }

  async validate(
    accessToken: string,
    _refreshToken: string,
    profile: any,
    done: (error: any, user?: any) => void,
  ): Promise<any> {
    const { id, username, emails, displayName, photos } = profile;
    
    // GitHub may not provide email if user hasn't made it public
    // Fallback to noreply email, but this should be handled in the service
    const email = emails?.[0]?.value || `${username}@users.noreply.github.com`;
    
    const user = {
      provider: 'github',
      providerAccountId: id.toString(),
      email,
      firstName: displayName || username || null,
      lastName: null,
      picture: photos?.[0]?.value || null,
      accessToken,
    };
    done(null, user);
  }
}

