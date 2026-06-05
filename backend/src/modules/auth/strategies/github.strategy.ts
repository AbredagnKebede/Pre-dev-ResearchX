import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-github2';
import { ConfigService } from '@nestjs/config';
import type { OAuthProfile } from '../auth.service';

type PassportProfile = {
  id: string | number;
  username?: string;
  displayName?: string;
  emails?: Array<{ value: string }>;
  photos?: Array<{ value: string }>;
};

type DoneCallback = (error: Error | null, user?: OAuthProfile) => void;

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
    _accessToken: string,
    _refreshToken: string,
    profile: PassportProfile,
    done: DoneCallback
  ): Promise<void> {
    const { id, username, emails, displayName, photos } = profile;

    // GitHub may not provide email if user hasn't made it public; fall back to
    // the noreply form, which the service rejects so login fails cleanly.
    const email = emails?.[0]?.value || `${username}@users.noreply.github.com`;

    const user: OAuthProfile = {
      provider: 'github',
      providerAccountId: id.toString(),
      email,
      firstName: displayName || username || null,
      lastName: null,
      picture: photos?.[0]?.value || null,
    };
    done(null, user);
  }
}
