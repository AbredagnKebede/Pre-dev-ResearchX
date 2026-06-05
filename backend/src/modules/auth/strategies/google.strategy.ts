import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy, VerifyCallback } from 'passport-google-oauth20';
import { ConfigService } from '@nestjs/config';
import type { OAuthProfile } from '../auth.service';

type PassportProfile = {
  id: string;
  emails?: Array<{ value: string }>;
  name?: { givenName?: string; familyName?: string };
  photos?: Array<{ value: string }>;
};

@Injectable()
export class GoogleStrategy extends PassportStrategy(Strategy, 'google') {
  constructor(configService: ConfigService) {
    super({
      clientID: configService.get<string>('GOOGLE_CLIENT_ID'),
      clientSecret: configService.get<string>('GOOGLE_CLIENT_SECRET'),
      callbackURL: configService.get<string>('GOOGLE_CALLBACK_URL'),
      scope: ['email', 'profile'],
    });
  }

  async validate(
    _accessToken: string,
    _refreshToken: string,
    profile: PassportProfile,
    done: VerifyCallback
  ): Promise<void> {
    const { id, emails, name, photos } = profile;

    const email = emails?.[0]?.value;
    if (!email) {
      return done(new Error('Email not provided by Google OAuth'), undefined);
    }

    const user: OAuthProfile = {
      provider: 'google',
      providerAccountId: id,
      email,
      firstName: name?.givenName || null,
      lastName: name?.familyName || null,
      picture: photos?.[0]?.value || null,
    };
    done(null, user);
  }
}
