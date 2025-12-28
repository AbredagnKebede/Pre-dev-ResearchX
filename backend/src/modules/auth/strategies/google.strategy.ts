import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy, VerifyCallback } from 'passport-google-oauth20';
import { ConfigService } from '@nestjs/config';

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
    accessToken: string,
    _refreshToken: string,
    profile: any,
    done: VerifyCallback,
  ): Promise<any> {
    const { id, emails, name, photos } = profile;
    
    // Email is required for OAuth authentication
    const email = emails?.[0]?.value;
    if (!email) {
      return done(new Error('Email not provided by Google OAuth'), undefined);
    }
    
    const user = {
      provider: 'google',
      providerAccountId: id,
      email,
      firstName: name?.givenName || null,
      lastName: name?.familyName || null,
      picture: photos?.[0]?.value || null,
      accessToken,
    };
    done(null, user);
  }
}

